// Datei-Upload: lädt Dateien in Stücken hoch und zeigt die Download-Seite.
// Link-Aufbau: /upload.html?f=<id>
(function () {
  const { toast, copyText, escapeHtml, formatBytes } = Satho;
  const $ = (id) => document.getElementById(id);

  // Unter 1 MB bleiben: mehr lässt nginx ohne eigene Einstellung nicht durch
  const CHUNK = 1000 * 1000;
  const MAX_RETRIES = 12;

  const formatDate = (ms) => new Date(ms).toLocaleString('de-DE', { dateStyle: 'medium', timeStyle: 'short' });
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));

  const viewId = new URLSearchParams(location.search).get('f');
  if (viewId !== null) initView(viewId);
  else initManage();

  // ===== Herunterladen =====
  async function initView(id) {
    $('view').classList.remove('hidden');
    $('head-text').textContent = 'Jemand hat eine Datei mit dir geteilt.';
    if (!id) return $('view-gone').classList.remove('hidden');
    const url = `/api/files/${encodeURIComponent(id)}`;
    try {
      const r = await fetch(url);
      if (r.status === 404) return $('view-gone').classList.remove('hidden');
      if (!r.ok) throw new Error();
      const file = await r.json();
      $('view-name').textContent = file.name;
      $('view-info').textContent = `${formatBytes(file.size)} · verfügbar bis ${formatDate(file.expiresAt)}`;
      $('view-download').href = url + '/download';
      $('view-file').classList.remove('hidden');
    } catch (e) {
      $('view-error').classList.remove('hidden');
    }
  }

  // ===== Hochladen =====
  function initManage() {
    const token = Auth.requireAuth();
    if (!token) return;
    $('manage').classList.remove('hidden');

    const queue = [];
    const activeIds = new Set();
    let running = false;

    $('file-input').addEventListener('change', (e) => {
      addFiles(e.target.files);
      e.target.value = '';
    });
    const zone = $('dropzone');
    // Auf der ganzen Seite abfangen, sonst öffnet der Browser eine daneben abgelegte Datei
    document.addEventListener('dragover', (e) => { e.preventDefault(); zone.classList.add('over'); });
    document.addEventListener('dragleave', (e) => { if (!e.relatedTarget) zone.classList.remove('over'); });
    document.addEventListener('drop', (e) => {
      e.preventDefault();
      zone.classList.remove('over');
      addFiles(e.dataTransfer.files);
    });
    window.addEventListener('beforeunload', (e) => { if (running) e.preventDefault(); });

    function addFiles(list) {
      Array.from(list).forEach((file) => {
        const el = document.createElement('div');
        el.className = 'file';
        el.innerHTML = `<div class="file-name">${escapeHtml(file.name)}</div>
          <progress max="${file.size || 1}" value="0"></progress>
          <div class="row"><span class="faint grow" role="status">Wartet…</span>
          <button class="btn ghost small">Abbrechen</button></div>`;
        $('uploads').appendChild(el);
        const job = { file, el, expiresIn: $('expiry').value, abort: new AbortController() };
        job.status = (text) => { el.querySelector('[role=status]').textContent = text; };
        el.querySelector('button').addEventListener('click', () => { job.abort.abort(); el.remove(); });
        queue.push(job);
      });
      processQueue();
    }

    async function processQueue() {
      if (running) return;
      running = true;
      while (queue.length) {
        const job = queue.shift();
        if (job.abort.signal.aborted) continue;
        try {
          await upload(job);
          job.el.remove();
          toast('Hochgeladen: ' + job.file.name);
        } catch (e) {
          // Reste auf dem Server gleich löschen, sonst belegen sie Speicherplatz
          if (job.id) await request('DELETE', '/' + job.id).catch(() => {});
          if (!job.abort.signal.aborted) {
            job.status('❌ ' + e.message);
            job.el.querySelector('button').textContent = 'Schließen';
          }
        }
        activeIds.delete(job.id);
        await loadFiles();
      }
      running = false;
    }

    // Eigener fetch statt Auth.api: Das würde bei einem Fehler die Seite verlassen
    // und damit den laufenden Upload abbrechen.
    async function request(method, path, { body, json, signal } = {}) {
      const headers = { Authorization: 'Bearer ' + token };
      if (json) { headers['Content-Type'] = 'application/json'; body = JSON.stringify(json); }
      else if (body) headers['Content-Type'] = 'application/octet-stream';
      const r = await fetch('/api/files' + path, { method, headers, body, signal });
      const data = await r.json().catch(() => ({}));
      if (!r.ok) {
        const expired = r.status === 401 || r.status === 403;
        const err = new Error(expired ? 'Bitte neu anmelden' : data.msg || 'Serverfehler ' + r.status);
        err.status = r.status;
        err.received = data.received;
        throw err;
      }
      return data;
    }

    async function upload(job) {
      const { file } = job;
      const signal = job.abort.signal;
      // Ohne signal: Sonst bliebe bei „Abbrechen“ die ID unbekannt und der Eintrag liegen
      job.id = (await request('POST', '', { json: { name: file.name, size: file.size, expiresIn: job.expiresIn } })).id;
      activeIds.add(job.id);

      let offset = 0;
      let retries = 0;
      const started = Date.now();
      while (offset < file.size) {
        signal.throwIfAborted();
        // Vorab lesen: So fällt eine gelöschte oder geänderte Datei hier auf und nicht als Netzfehler
        let chunk;
        try {
          chunk = await file.slice(offset, offset + CHUNK).arrayBuffer();
        } catch (e) {
          throw new Error('Die Datei lässt sich nicht mehr lesen');
        }
        try {
          offset = (await request('PUT', `/${job.id}?offset=${offset}`, { body: chunk, signal })).received;
          retries = 0;
          const speed = offset / Math.max(1, Date.now() - started) * 1000;
          job.el.querySelector('progress').value = offset;
          job.status(`${Math.floor(offset / file.size * 100)} % · ${formatBytes(offset)} von ${formatBytes(file.size)}`
            + ` · ${formatBytes(Math.round(speed))}/s · noch ${formatDuration((file.size - offset) / speed)}`);
        } catch (e) {
          if (signal.aborted) throw e;
          const temporary = !e.status || e.status === 409 || e.status === 429 || e.status >= 500;
          if (!temporary || ++retries > MAX_RETRIES) {
            throw e.status ? e : new Error('Keine Verbindung zum Server');
          }
          if (e.status === 409 && Number.isInteger(e.received)) { offset = e.received; continue; }
          job.status('Verbindung unterbrochen, geht gleich weiter…');
          await wait(Math.min(30000, 1000 * 2 ** (retries - 1)));
        }
      }
    }

    function formatDuration(sec) {
      if (sec < 60) return Math.ceil(sec) + ' s';
      if (sec < 3600) return Math.ceil(sec / 60) + ' min';
      return `${Math.floor(sec / 3600)} h ${Math.floor(sec % 3600 / 60)} min`;
    }

    async function loadFiles() {
      let data;
      try {
        data = await request('GET', '');
      } catch (e) {
        if (e.status === 401 || e.status === 403) {
          if (queue.length) return;
          Auth.clearToken();
          return Auth.requireAuth();
        }
        return toast('Deine Dateien konnten nicht geladen werden', true);
      }
      $('limit-text').textContent = `Bis ${+(data.maxSize / 1024 ** 3).toFixed(2)} GB pro Datei`;
      $('usage').textContent = `${formatBytes(data.used)} von ${formatBytes(data.quota)} belegt`;
      const files = data.files.filter((f) => !activeIds.has(f.id));
      const box = $('files');
      box.innerHTML = files.length ? '' : '<p class="muted" style="margin:0">Noch nichts hochgeladen.</p>';
      files.forEach((f) => {
        const done = f.received === f.size;
        const el = document.createElement('div');
        el.className = 'file';
        el.innerHTML = `<div class="file-name">${escapeHtml(f.name)}</div>
          <div class="faint">${formatBytes(f.size)} · ${done
            ? `${f.downloads}× heruntergeladen · bis ${formatDate(f.expiresAt)}`
            : 'Upload nicht abgeschlossen'}</div>
          <div class="row">${done ? '<button class="btn small" data-act="copy">Link kopieren</button>' : ''}
          <button class="btn ghost small danger" data-act="delete">Löschen</button></div>`;
        if (done) {
          el.querySelector('[data-act=copy]').addEventListener('click', () =>
            copyText(`${location.origin}/upload.html?f=${f.id}`));
        }
        el.querySelector('[data-act=delete]').addEventListener('click', async () => {
          if (!confirm(`„${f.name}“ löschen? Der Link funktioniert dann nicht mehr.`)) return;
          try { await request('DELETE', '/' + f.id); } catch (e) { toast(e.message, true); }
          loadFiles();
        });
        box.appendChild(el);
      });
    }

    loadFiles();
  }
})();
