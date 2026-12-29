// Datei-Upload: große Dateien auf den Server laden und per Link weitergeben.
// Anders als beim Datei-Drop muss der Empfänger nicht gleichzeitig online sein.
//
// Die Datei kommt in kleinen Stücken an (PUT mit ?offset=…). So reicht das
// nginx-Standardlimit von 1 MB pro Anfrage, und nach einem Verbindungsabbruch
// geht es an derselben Stelle weiter.
//
// expires_at gilt doppelt: Während des Uploads ist es die Frist, nach der ein
// abgebrochener Upload weggeräumt wird, danach das Ablaufdatum der Datei.
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const { raw } = require('body-parser');

const GB = 1024 ** 3;
const gbFromEnv = (name, fallback) => {
  const n = Number.parseFloat(process.env[name]);
  return Math.floor((n >= 0 ? n : fallback) * GB);
};

const EXPIRY_OPTIONS = { '1d': 86400, '7d': 7 * 86400, '30d': 30 * 86400 };
const UNFINISHED_TTL = 24 * 3600 * 1000;
const EXT = '.upload';
const STORED_FILE = /^[\w-]{22}\.upload$/;

module.exports = function mountFiles({ app, db, authenticateToken }) {
  const DIR = path.resolve(process.env.UPLOAD_DIR || path.join(__dirname, '..', 'uploads'));
  const MAX_SIZE = gbFromEnv('UPLOAD_MAX_GB', 3);
  const USER_QUOTA = gbFromEnv('UPLOAD_USER_GB', 10);
  const DISK_RESERVE = gbFromEnv('UPLOAD_RESERVE_GB', 5);

  fs.mkdirSync(DIR, { recursive: true, mode: 0o700 });
  const filePath = (id) => path.join(DIR, id + EXT);

  db.run(`CREATE TABLE IF NOT EXISTS files (
    id TEXT PRIMARY KEY,
    user_id INTEGER NOT NULL,
    name TEXT NOT NULL,
    size INTEGER NOT NULL,
    received INTEGER NOT NULL DEFAULT 0,
    ttl INTEGER NOT NULL,
    downloads INTEGER NOT NULL DEFAULT 0,
    expires_at INTEGER NOT NULL,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY(user_id) REFERENCES users(id) ON DELETE CASCADE
  )`, cleanup);

  const run = (sql, params) => new Promise((resolve, reject) => {
    db.run(sql, params, function (err) { err ? reject(err) : resolve(this.changes); });
  });
  const get = (sql, params) => new Promise((resolve, reject) => {
    db.get(sql, params, (err, row) => (err ? reject(err) : resolve(row)));
  });
  const all = (sql, params) => new Promise((resolve, reject) => {
    db.all(sql, params, (err, rows) => (err ? reject(err) : resolve(rows)));
  });

  function cleanName(name) {
    const s = String(name || '').replace(/[\u0000-\u001f\u007f/\\]/g, '_').trim().slice(0, 200);
    return Buffer.from(s).toString() || 'datei'; // ersetzt halbe Emojis, an denen der Download-Header scheitert
  }

  // Umlaute gehören in filename*, sonst speichern manche Browser die Datei als „_“
  function contentDisposition(name) {
    const ascii = name.replace(/[^\x20-\x7e]/g, '_').replace(/["%]/g, '_');
    const utf8 = encodeURIComponent(name).replace(/['()*]/g, (c) => '%' + c.charCodeAt(0).toString(16));
    return `attachment; filename="${ascii}"; filename*=UTF-8''${utf8}`;
  }

  // ===== Hochladen (nur mit Login) =====

  app.get('/api/files', authenticateToken, async (req, res) => {
    const files = await all(
      `SELECT id, name, size, received, downloads, expires_at AS expiresAt FROM files
       WHERE user_id = ? AND expires_at > ? ORDER BY created_at DESC, rowid DESC`,
      [req.user.id, Date.now()]
    );
    res.json({ files, used: files.reduce((sum, f) => sum + f.size, 0), quota: USER_QUOTA, maxSize: MAX_SIZE });
  });

  app.post('/api/files', authenticateToken, async (req, res) => {
    const { name, size, expiresIn } = req.body || {};
    if (!Number.isSafeInteger(size) || size < 1) return res.status(400).json({ msg: 'Die Datei ist leer' });
    if (size > MAX_SIZE) return res.status(413).json({ msg: `Die Datei ist zu groß (höchstens ${+(MAX_SIZE / GB).toFixed(2)} GB)` });

    const id = crypto.randomBytes(16).toString('base64url');
    const ttl = EXPIRY_OPTIONS[expiresIn] || EXPIRY_OPTIONS['7d'];
    const disk = await fs.promises.statfs(DIR);
    const free = disk.bavail * disk.bsize;

    // Prüfen und Reservieren in einem Schritt, damit zwei gleichzeitige
    // Uploads nicht zusammen über das Limit kommen.
    const inserted = await run(
      `INSERT INTO files (id, user_id, name, size, ttl, expires_at)
       SELECT ?, ?, ?, ?, ?, ?
       WHERE (SELECT COALESCE(SUM(size), 0) FROM files WHERE user_id = ?) + ? <= ?
         AND (SELECT COALESCE(SUM(size - received), 0) FROM files) + ? <= ?`,
      [id, req.user.id, cleanName(name), size, ttl, Date.now() + UNFINISHED_TTL,
        req.user.id, size, USER_QUOTA, size, free - DISK_RESERVE]
    );
    if (!inserted) {
      const row = await get('SELECT COALESCE(SUM(size), 0) AS used FROM files WHERE user_id = ?', [req.user.id]);
      const msg = row.used + size > USER_QUOTA
        ? 'Dein Speicherplatz reicht nicht. Lösch erst ältere Dateien.'
        : 'Auf dem Server ist gerade nicht genug Platz frei.';
      return res.status(507).json({ msg });
    }
    await fs.promises.writeFile(filePath(id), '', { flag: 'wx', mode: 0o600 });
    res.json({ id });
  });

  app.put('/api/files/:id', authenticateToken, raw({ type: () => true, limit: '8mb' }), async (req, res) => {
    const file = await get('SELECT * FROM files WHERE id = ? AND user_id = ?', [req.params.id, req.user.id]);
    if (!file) return res.status(404).json({ msg: 'Upload nicht (mehr) vorhanden' });
    const offset = Number(req.query.offset);
    // Kam ein Stück an, aber die Antwort ging verloren, macht der Browser hier weiter
    if (offset !== file.received) return res.status(409).json({ msg: 'Falsche Position', received: file.received });
    const chunk = req.body;
    if (!Buffer.isBuffer(chunk) || !chunk.length || offset + chunk.length > file.size) {
      return res.status(400).json({ msg: 'Ungültige Daten' });
    }

    let handle;
    try {
      handle = await fs.promises.open(filePath(file.id), 'r+');
      let written = 0;
      while (written < chunk.length) {
        written += (await handle.write(chunk, written, chunk.length - written, offset + written)).bytesWritten;
      }
    } catch (e) {
      if (e.code === 'ENOENT') return res.status(404).json({ msg: 'Upload nicht (mehr) vorhanden' });
      throw e;
    } finally {
      if (handle) await handle.close();
    }

    const received = offset + chunk.length;
    const done = received === file.size;
    const expiresAt = Date.now() + (done ? file.ttl * 1000 : UNFINISHED_TTL);
    const changed = await run(
      'UPDATE files SET received = ?, expires_at = ? WHERE id = ? AND received = ?',
      [received, expiresAt, file.id, offset]
    );
    if (!changed) {
      const now = await get('SELECT received FROM files WHERE id = ?', [file.id]);
      return now
        ? res.status(409).json({ msg: 'Falsche Position', received: now.received })
        : res.status(404).json({ msg: 'Upload nicht (mehr) vorhanden' });
    }
    res.json({ received, done });
  });

  app.delete('/api/files/:id', authenticateToken, async (req, res) => {
    const changed = await run('DELETE FROM files WHERE id = ? AND user_id = ?', [req.params.id, req.user.id]);
    if (!changed) return res.status(404).json({ msg: 'Datei nicht gefunden' });
    await fs.promises.rm(filePath(req.params.id), { force: true });
    res.json({ ok: true });
  });

  // ===== Herunterladen (ohne Login, der Link ist der Schlüssel) =====

  const findFinished = (id) =>
    get('SELECT id, name, size, expires_at FROM files WHERE id = ? AND received = size AND expires_at > ?', [id, Date.now()]);

  app.get('/api/files/:id', async (req, res) => {
    const file = await findFinished(req.params.id);
    if (!file) return res.status(404).json({ msg: 'Datei nicht (mehr) vorhanden' });
    res.set('Cache-Control', 'no-store');
    res.json({ name: file.name, size: file.size, expiresAt: file.expires_at });
  });

  app.get('/api/files/:id/download', async (req, res) => {
    const file = await findFinished(req.params.id);
    if (!file) return res.status(404).type('text').send('Diese Datei gibt es nicht (mehr).');
    // Fortgesetzte Downloads (Range ab > 0) nicht noch einmal zählen
    if (req.method === 'GET' && /^(bytes=0-.*)?$/.test(req.headers.range || '')) {
      await run('UPDATE files SET downloads = downloads + 1 WHERE id = ?', [file.id]);
    }
    // Immer als Download und nie als Seite: Eine hochgeladene HTML-Datei dürfte
    // sonst im Namen dieser Domain laufen und an Login-Tokens kommen.
    res.sendFile(file.id + EXT, {
      root: DIR,
      cacheControl: false,
      headers: {
        'Content-Type': 'application/octet-stream',
        'Content-Disposition': contentDisposition(file.name),
        'Content-Security-Policy': "sandbox; default-src 'none'",
        'Cache-Control': 'private, no-store',
        'X-Accel-Buffering': 'no', // nginx soll nicht erst alles zwischenspeichern
      },
    }, (err) => {
      if (err && !res.headersSent) res.status(404).type('text').send('Diese Datei gibt es nicht (mehr).');
    });
  });

  // ===== Aufräumen =====
  // Löscht Abgelaufenes und Dateien ohne Eintrag (z. B. nach einer Konto-Löschung).
  // Erst den Ordner lesen, dann die Tabelle: So wird kein neuer Upload erwischt.
  async function cleanup() {
    try {
      await run('DELETE FROM files WHERE expires_at <= ?', [Date.now()]);
      const stored = (await fs.promises.readdir(DIR)).filter((f) => STORED_FILE.test(f));
      const known = new Set((await all('SELECT id FROM files', [])).map((r) => r.id + EXT));
      for (const f of stored) {
        if (!known.has(f)) await fs.promises.rm(path.join(DIR, f), { force: true });
      }
    } catch (e) {
      console.error('❌ Aufräumen der Uploads fehlgeschlagen:', e.message);
    }
  }
  setInterval(cleanup, 10 * 60 * 1000).unref();
};
