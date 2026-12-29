# 🎬 Watchlist

Eine selbst gehostete Watchlist für **Filme, Serien, Anime und Spiele** – mit eigenen Rankings, Freunden und geteilten Listen.

Live: https://watchlist.satho-net.de · 📜 [Changelog](CHANGELOG.md) · ⚖️ [Lizenz](LICENSE)

## Features

- **Filme & Serien** über [TMDB](https://www.themoviedb.org/) – Suche, Details, Trailer, Empfehlungen, Streaming-Anbieter (DE)
- **Episoden-Tracking** pro Staffel, inklusive anstehender Folgen
- **Anime** über [AniList](https://anilist.co/)
- **Spiele** über [RAWG](https://rawg.io/) mit eigenem Spiele-Ranking
- **Rankings** für Filme/Serien und Spiele
- **Freunde** – Nutzer suchen, Anfragen senden, Profile ansehen
- **Geteilte Listen** mit mehreren Mitgliedern
- **Konten** mit Login, Registrierung und Passwort-Reset
- **Datei-Drop** (`/drop.html`) – Dateien und Text direkt zwischen eigenen Geräten und zu Freunden schicken (WebRTC, Daten gehen nicht über den Server)
- **Datei-Upload** (`/upload.html`) – Dateien bis 3 GB auf den Server laden und per Link weitergeben, Herunterladen geht ohne Konto
- **Watch-Party** (`/party.html`) – Videos gemeinsam und synchron schauen: YouTube, Trailer, direkte Video-Links (mp4, webm, m3u8) oder eigene Dateien per Drag & Drop, mit Chat und Warteschlange
- **Geheimlink** (`/secret.html`) – Text im Browser verschlüsseln, Link funktioniert genau einmal
- **Benachrichtigungen** (`/push.html`) – Web-Push aufs Handy/den PC bei Logins und Freundschaftsanfragen, plus Webhook für eigene Skripte
- **Android-App** (`android/`) – eigene Leiste unten, Handy-Layout, Benachrichtigungen ohne Web-Push, Update-Hinweis, App-Links; APK unter [Releases](https://github.com/krammesleon-afk/Watchlist/releases/latest)

## Technik

| Bereich  | Verwendet |
|----------|-----------|
| Server   | Node.js (≥ 18), Express 5 |
| Datenbank | SQLite (`watchlist.db`) |
| Login    | JWT + bcrypt |
| Frontend | HTML, CSS, Vanilla JS (`public/`) |

Alle Anfragen an TMDB, RAWG und AniList laufen über den Server. Die API-Keys bleiben dadurch auf dem Server und sind im Browser nicht sichtbar.

## Projektstruktur

```
server.js             Express-Server mit den Watchlist-API-Routen
features/             Zusatzfunktionen: Datei-Drop, Datei-Upload, Watch-Party, Geheimlinks, Push
cockpit.js            Messwerte & Ausfall-Erkennung fürs Server-Cockpit
public/               Frontend (wird statisch ausgeliefert)
scripts/              .env ver-/entschlüsseln, Datenbank-Backup
.env.example          Vorlage für die Umgebungsvariablen
.env.gpg              Verschlüsselte .env (nur mit Passwort lesbar)
CHANGELOG.md          Änderungsverlauf
```

Nicht im Repo (siehe `.gitignore`): `.env`, `watchlist.db`, `node_modules/`.

## Installation

```bash
git clone https://github.com/krammesleon-afk/Watchlist.git
cd Watchlist
npm install
```

Danach die `.env` anlegen – **eine** der beiden Varianten:

```bash
# a) Aus der verschlüsselten Datei (fragt nach dem Passwort)
npm run env:decrypt

# b) Neu aus der Vorlage
cp .env.example .env   # und Werte eintragen
```

Starten:

```bash
npm start
```

Der Server läuft dann auf `http://localhost:3000` (bzw. dem `PORT` aus der `.env`). Die Datenbank `watchlist.db` wird beim ersten Start automatisch angelegt.

## Umgebungsvariablen

| Variable       | Beschreibung |
|----------------|--------------|
| `JWT_SECRET`   | Langer, zufälliger String zum Signieren der Login-Tokens |
| `PORT`         | Port des Servers (Standard: 3000) |
| `CORS_ORIGINS` | Erlaubte Domains, kommagetrennt |
| `TMDB_API_KEY` | Key von [themoviedb.org](https://www.themoviedb.org/settings/api) |
| `RAWG_API_KEY` | Key von [rawg.io](https://rawg.io/apidocs) |
| `DEVELOPER_USERS` | Benutzernamen mit Zugriff aufs Server-Cockpit (kommagetrennt) |
| `UPLOAD_DIR` | Ordner für hochgeladene Dateien (Standard: `uploads/`) |
| `UPLOAD_MAX_GB` | Größte erlaubte Datei (Standard: 3) |
| `UPLOAD_USER_GB` | Speicherplatz pro Nutzer (Standard: 10) |
| `UPLOAD_RESERVE_GB` | So viel Platz bleibt auf der Platte immer frei (Standard: 5) |

Einen sicheren `JWT_SECRET` erzeugen:

```bash
node -e "console.log(require('crypto').randomBytes(48).toString('hex'))"
```

## Keys verschlüsselt im Repo

Die `.env` selbst wird nie hochgeladen. Damit die Keys trotzdem von überall verfügbar sind, liegt eine verschlüsselte Kopie als `.env.gpg` im Repo (GPG, AES-256, mit Passwort).

```bash
npm run env:encrypt   # .env  -> .env.gpg   (danach committen & pushen)
npm run env:decrypt   # .env.gpg -> .env
```

Nach jeder Änderung an der `.env` neu verschlüsseln. Ohne das Passwort lässt sich die Datei nicht wiederherstellen.

## Betrieb als Dienst (systemd)

Auf dem Server läuft die App als `watchlist.service`:

```ini
[Unit]
Description=Watchlist Node.js Application
After=network-online.target

[Service]
Type=simple
User=leon
WorkingDirectory=/home/leon/server
ExecStart=/usr/bin/node server.js
Restart=on-failure
RestartSec=5
Environment=NODE_ENV=production

[Install]
WantedBy=multi-user.target
```

```bash
sudo systemctl restart watchlist.service   # neu starten
journalctl -u watchlist.service -f         # Logs ansehen
```

**Passwort-Reset:** Es wird keine E-Mail verschickt. Der Reset-Code erscheint im Server-Log (`journalctl`) und muss dem Nutzer manuell weitergegeben werden.

## Backup

`scripts/backup.js` erstellt eine konsistente Kopie der Datenbank (auch während der Server läuft) nach `~/backups/watchlist/` und behält die letzten 8 Sicherungen.

```bash
npm run backup
```

Auf dem Server läuft es automatisch jeden **Sonntag um 03:30** per Cronjob (`crontab -l`). Das Log steht in `~/backups/watchlist/backup.log`.

Wiederherstellen: Dienst stoppen, Sicherung als `watchlist.db` zurückkopieren (und vorhandene `watchlist.db-wal`/`-shm` löschen), Dienst starten.

> Die Backups liegen auf demselben Server. Gegen einen Plattenausfall hilft nur, sie ab und zu woanders hin zu kopieren.

## Server-Cockpit

`/cockpit.html` zeigt CPU, RAM, Temperatur, Netzwerk und Festplatte live (alle 5 s, Verlauf bis 60 Minuten) sowie Ausfälle und Neustarts der letzten 90 Tage.

- **Nur für Entwickler:** Zugriff haben die Benutzernamen in `DEVELOPER_USERS` (`.env`, kommagetrennt). Für alle anderen ist die Kachel auf der Startseite unsichtbar und die API antwortet mit `403`.
- **Ausfälle:** Der Server schreibt alle 30 s ein Lebenszeichen in die Datenbank. Liegt beim Start eine Lücke von mehr als 90 s, wird sie als Ausfall verbucht, sonst als Neustart.
- Der Server läuft als LXC-Container: CPU und RAM sind die des Containers, die Temperatur und die „Host-Last“ die des Proxmox-Hosts.
- Code: `cockpit.js` (Server), `public/cockpit.html` + `public/cockpit.js` (Seite).

## Gleichzeitiges Bearbeiten

- **Watchlist:** Jede Speicherung trägt eine Versionsnummer. Hat ein anderes Gerät inzwischen gespeichert, antwortet der Server mit `409`, und der Browser führt beide Stände zusammen (Einträge und einzelne Felder, z. B. gesehene Episoden).
- **Geteilte Listen:** Einträge werden einzeln hinzugefügt, entfernt und kommentiert (`POST/DELETE/PATCH /api/shared-lists/:id/items`). Änderungen mehrerer Mitglieder überschreiben sich nicht.

## Benachrichtigungen (Web-Push)

Es wird **kein Entwicklerkonto** bei Google oder Apple gebraucht. Web-Push ist ein offener Standard: Der Server weist sich mit einem eigenen VAPID-Schlüsselpaar aus, die Browser-Hersteller stellen die Nachrichten kostenlos zu.

- Das Schlüsselpaar wird beim ersten Start automatisch erzeugt und in der Datenbank (`app_config`) gespeichert. Wer es lieber in der `.env` hat: `npx web-push generate-vapid-keys` und `VAPID_PUBLIC_KEY`/`VAPID_PRIVATE_KEY` setzen. **Nicht wechseln**, sonst müssen alle Geräte neu aktiviert werden.
- `VAPID_SUBJECT` (z. B. `mailto:du@example.de`) ist eine Kontaktadresse für die Push-Dienste, falls etwas schiefläuft.
- **iPhone/iPad:** ab iOS 16.4, und nur wenn die Seite über „Teilen → Zum Home-Bildschirm“ installiert und von dort geöffnet wurde.
- **Server-Warnungen für Entwickler:** Wer in `DEVELOPER_USERS` steht, bekommt (abschaltbar auf `/push.html`) Push bei Ausfällen und Neustarts sowie wenn CPU oder RAM 5 Minuten über 90 %, die Temperatur 2 Minuten über 80 °C oder die Festplatte über 90 % liegt. Pro Warnung höchstens eine Nachricht pro Stunde, plus Entwarnung. Ein Ausfall wird gemeldet, sobald der Server wieder läuft – während er aus ist, kann er selbst nichts schicken.
- Eigene Skripte schicken Nachrichten über die geheime Webhook-Adresse von `/push.html`:

```bash
curl -d "Backup fertig ✅" https://watchlist.satho-net.de/api/push/hook/<token>
```

## Android-App

Im Ordner `android/` liegt eine kleine Android-App, die die Seite im Vollbild lädt, ohne Browserleiste und mit eigenem Icon. Datei-Auswahl, Downloads (auch Watchlist-Export und Datei-Drop), Kamera/Mikrofon und Vollbild-Videos funktionieren. Links zu anderen Seiten öffnen sich im Browser.

Die App hat eine eigene Leiste unten (Start, Watchlist, Games, Freunde, Mehr) und ein Handy-Layout. Dafür wird die Webseite **nicht** geändert: Die App spielt `android/app/src/main/assets/app-mobile.css` in jede Seite ein und markiert sie mit `html.sn-app` und `data-sn-page="…"` (z. B. `index`, `games`). Anpassungen am Handy-Design also dort machen. Zum Ausprobieren am PC reicht es, die Datei in den DevTools mit Handy-Ansicht einzufügen und `<html>` die Klasse `sn-app` zu geben.

**Herunterladen:** [satho-net.apk (neueste Version)](https://github.com/krammesleon-afk/Watchlist/releases/latest/download/satho-net.apk). Auf dem Handy öffnen und „Aus dieser Quelle installieren“ erlauben.

**Neue Version bauen:** Das übernimmt GitHub Actions (`.github/workflows/android-apk.yml`). Unter *Actions → Android-APK → Run workflow* eine Versionsnummer eingeben, oder einen Tag pushen:

```bash
git tag app-v1.1 && git push origin app-v1.1
```

Die APK landet dann als Release auf GitHub. Updates einfach über die alte App installieren, die Anmeldung bleibt erhalten.

- Die App lädt `https://watchlist.satho-net.de`. Für einen anderen Server beim Bauen `-PappUrl=https://…` mitgeben.
- **Signatur (einmal einrichten):** Android installiert Updates nur, wenn sie mit demselben Schlüssel signiert sind. Unter *Settings → Secrets and variables → Actions* vier Secrets anlegen: `ANDROID_KEYSTORE_BASE64` (die `.jks`-Datei als Base64), `ANDROID_KEYSTORE_PASSWORD`, `ANDROID_KEY_ALIAS`, `ANDROID_KEY_PASSWORD`. Ohne diese Secrets wird mit einem Wegwerf-Schlüssel signiert: Die App läuft dann zwar, aber jedes Update braucht eine Neuinstallation. Einen Schlüssel erzeugen: `keytool -genkeypair -keystore satho-net.jks -alias satho-net -keyalg RSA -keysize 2048 -validity 36500 -dname "CN=Satho-Net"`, dann `base64 -w0 satho-net.jks`. **Den Schlüssel gut aufheben und nie ins Repo legen.**
- Web-Push-Benachrichtigungen gehen in der App nicht, weil ein Android-WebView kein Web-Push kann. Dafür die Seite weiter im Browser bzw. als installierte Web-App nutzen.
- Kein Play Store: Die APK wird direkt installiert, es braucht kein Entwicklerkonto.

## Live-Verbindungen hinter nginx

Datei-Drop und Watch-Party nutzen Server-Sent Events (`/api/drop/events`, `/api/party/:code/events`). Der Server setzt `X-Accel-Buffering: no` und schickt alle 25 s ein Ping, das reicht mit den nginx-Standardeinstellungen. Watch-Party-Räume und Drop-Geräte leben nur im Arbeitsspeicher – nach einem Neustart verbinden sich die Seiten von selbst neu, offene Räume sind dann aber weg.

Datei-Drop verbindet die Geräte direkt (STUN, kein eigener TURN-Server). Im selben WLAN klappt das immer; zwischen manchen Mobilfunknetzen kann die direkte Verbindung scheitern.

## Datei-Upload

- **Hochladen** können alle mit Konto, **herunterladen** alle, die den Link haben.
- Dateien werden nach 1, 7 oder 30 Tagen automatisch gelöscht, abgebrochene Uploads nach 24 Stunden.
- Der Browser schickt die Datei in Stücken unter 1 MB. Damit reicht das nginx-Standardlimit (`client_max_body_size 1m`), und nach einem Verbindungsabbruch geht der Upload an derselben Stelle weiter, solange die Seite offen bleibt.
- Die Dateien liegen unverschlüsselt in `uploads/` und sind nicht im Datenbank-Backup enthalten.

## Hinweis zu sqlite3

`sqlite3` ist bewusst auf Version 5 festgelegt. Version 6 braucht Node ≥ 20 und eine neuere glibc und startet auf dem aktuellen Server nicht.

## Datenquellen & Nutzungsbedingungen

Das Projekt ist nicht-kommerziell (keine Werbung, keine Bezahlung) und nutzt die kostenlosen APIs von TMDB, AniList und RAWG.

- **TMDB** – Quellenangabe mit TMDB-Logo und dem Satz *„This product uses the TMDB API but is not endorsed or certified by TMDB.“* steht unten auf der Watchlist, der Freunde-Seite und im Footer der Startseite. TMDB erlaubt, Daten höchstens 6 Monate zu speichern: Titel, Poster, Bewertung, Genres und Beschreibung in der Watchlist werden deshalb nach spätestens 150 Tagen automatisch neu von TMDB geholt (Feld `tmdbSyncedAt`, ein paar Einträge pro Seitenaufruf).
- **AniList** – Abfragen nur bei Bedarf, keine Massenabfragen, AniList dient nicht als Datenspeicher. „AniList“ kommt im Namen der Seite nicht vor.
- **RAWG** – Quelle wird im selben Hinweis genannt.

## Changelog

Alle Änderungen stehen im [CHANGELOG.md](CHANGELOG.md).

## Lizenz

[Apache License 2.0](LICENSE)
