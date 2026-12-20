# 🔥 Heatmap – Click-Tracking & Visualization

Eine leichtgewichtige Heatmap-Bibliothek, die das Klickverhalten von Besuchern auf einer Webseite aufzeichnet und als echte Heatmap visualisiert.

## 🚀 Schnellstart

### 1. Server installieren und starten

```bash
npm install
SITES="http://localhost:8080/*" ALLOW_PRIVATE_URLS=1 npm start
```

Seiten müssen vorab über `SITES` (oder `SITES_FILE`) konfiguriert werden – siehe
[Mehrere Seiten & Vorab-Konfiguration](#-mehrere-seiten--vorab-konfiguration).
Der Server läuft unter `http://localhost:3000`. `ALLOW_PRIVATE_URLS=1` ist nur für lokale
Tests nötig, damit Screenshots von `localhost` erlaubt sind.

### 2. Collector in deine Webseite einbinden

Füge folgendes `<script>`-Tag in die Seiten ein, deren Klicks du tracken möchtest:

```html
<script src="http://localhost:3000/collector.js"></script>
```

Optional kannst du Endpunkt und Batch-Intervall konfigurieren:

```html
<script
  src="http://localhost:3000/collector.js"
  data-endpoint="http://localhost:3000/click-data"
  data-batch-interval="500">
</script>
```

### 3. Heatmap ansehen

Öffne `http://localhost:3000/heatmap`, wähle die gewünschte URL aus dem Dropdown und klicke auf "Heatmap laden".

## 📡 API-Endpunkte

| Methode | Pfad | Beschreibung |
|---------|------|-------------|
| `POST` | `/click-data` | Klickdaten senden (einzel oder Batch) |
| `GET` | `/api/clicks?url=...&limit=...` | Klickdaten als JSON abrufen |
| `GET` | `/api/urls` | Alle getrackten URLs mit Anzahl |
| `GET` | `/api/screenshot?url=...` | Screenshot einer URL erstellen |
| `GET` | `/heatmap` | Heatmap-Viewer |
| `GET` | `/collector.js` | Client-Collector-Snippet |

## 📁 Projektstruktur

```
heatmap/
├── server.js                # Express-Server
├── package.json
├── .gitignore
├── lib/
│   ├── db.js                # SQLite-Datenbank-Layer
│   └── screenshot.js        # Puppeteer-Helper (Browser-Reuse + Cache)
├── public/
│   ├── collector.js         # Client-Tracking-Snippet
│   ├── heatmap-viewer.html  # Heatmap-Viewer Frontend
│   ├── heatmap-viewer.js    # Canvas-basierte Heatmap (SimpleHeat)
│   └── screenshots/         # Gecachte Screenshots
├── example/
│   ├── test-clicker.html    # Beispiel-Testseite
│   └── sites.json           # Beispiel für SITES_FILE
└── clicks.db                # SQLite-Datenbank (auto-erstellt)
```

## 🛠 Features

- **Echte Heatmap-Visualisierung** mit radialen Gradienten und Farbverlauf (blau → grün → gelb → rot)
- **Session-Tracking** via sessionStorage mit UUID
- **Batch-Writes** – Klicks werden im RAM gepuffert und alle 5 Sekunden in SQLite geschrieben
- **Screenshot-Cache** – Screenshots werden 1 Stunde gecached
- **Puppeteer-Browser-Reuse** – Browser-Instanz wird beim Serverstart einmal gestartet
- **Multi-URL-Support** – beliebig viele Seiten parallel tracken, im Viewer per Dropdown wählbar
- **Allowlist für Seiten** – nur vorab konfigurierte Seiten werden getrackt/gescreenshottet
- **Rate-Limiting** – 120 POST-Requests/Minute
- **Input-Validierung** – x/y auf plausible Werte geprüft
- **CORS-Support** für Cross-Origin-Tracking (automatisch aus den konfigurierten Seiten)
- **Graceful Shutdown** – Daten werden bei SIGINT/SIGTERM final in die DB geschrieben
- **Deckkraft-Regler** im Viewer für die Heatmap-Überlagerung

## ⚙️ Konfiguration (Umgebungsvariablen)

| Variable | Default | Beschreibung |
|----------|---------|-------------|
| `SITES` | – | **Pflicht:** Kommagetrennte URL-Muster der erlaubten Seiten, z. B. `https://example.com/*,https://shop.example.com/*` |
| `SITES_FILE` | – | **Alternative zu `SITES`:** Pfad zu JSON-Datei mit URL-Mustern (Array aus Strings oder `{"url": "..."}`), z. B. `example/sites.json` |
| `PORT` | `3000` | Server-Port |
| `HOST` | `127.0.0.1` | Bind-Adresse (nur Loopback per Default) |
| `AUTH_USER` / `AUTH_PASS` | – | Optionaler HTTP-Basic-Auth-Schutz für Viewer/APIs (Collector bleibt öffentlich) |
| `CORS_ORIGINS` | Origins aus `SITES` | Optional: kommagetrennte Origin-Allowlist für `POST /click-data` (überschreibt die automatisch aus `SITES` abgeleiteten Origins; `*` erlaubt alle; Lese-APIs sind same-origin only) |
| `ALLOW_PRIVATE_URLS` | – | `1` erlaubt Screenshots von localhost/privaten IPs (nur für lokale Entwicklung) |
| `TRUST_PROXY` | – | Anzahl vertrauenswürdiger Reverse-Proxies für Rate-Limiting |
| `CLICK_RATE_LIMIT` | `120` | POST-Requests pro Minute und IP auf `/click-data` |
| `SCREENSHOT_RATE_LIMIT` | `30` | Screenshot-Anfragen pro Minute und IP |
| `MAX_BUFFER_SIZE` | `100000` | Maximale Anzahl gepufferter Klicks im RAM |
| `MAX_CLICKS_PER_REQUEST` | `1000` | Maximale Klicks pro POST-Request |
| `PUPPETEER_NO_SANDBOX` | – | `1` startet Chromium mit `--no-sandbox` (nur in isolierten Containern) |

**Hinweis:** Die Beispielseite `example/test-clicker.html` muss über einen lokalen HTTP-Server
ausgeliefert werden (nicht per `file://` öffnen), z. B. mit
`npx serve example -l 8080` und `SITES="http://localhost:8080/*" ALLOW_PRIVATE_URLS=1 npm start`.
Für lokale Screenshots von `localhost` ist `ALLOW_PRIVATE_URLS=1` nötig.

## 🌐 Mehrere Seiten & Vorab-Konfiguration

Mehrere Seiten (auch unterschiedliche Domains) können gleichzeitig Klickdaten an eine
Heatmap-Instanz senden. Jede Seite muss dafür **vorab** in `SITES` oder `SITES_FILE`
konfiguriert werden – nicht konfigurierte Seiten werden abgewiesen.

### Muster-Syntax

| Muster | Bedeutung |
|--------|-----------|
| `https://example.com/*` | Alle Seiten der Domain `example.com` (inkl. Pfade/Query) |
| `https://example.com/pricing` | Exakt diese Seite |
| `https://example.com/pricing*` | Seite `pricing` inkl. Query-Parameter (`?utm=...`) |
| `https://shop.example.com/*` | Zweite Domain parallel |
| `http://localhost:8080/*` | Lokale Entwicklung |

- Wildcards (`*`) sind nur im Pfad/Query erlaubt, nicht im Hostnamen.
- `SITES` und `SITES_FILE` können kombiniert werden; die Einträge werden zusammengeführt.
- Eine Seite ohne Wildcard (exakte URL) erscheint im Viewer-Dropdown auch dann, wenn noch
  keine Klicks vorliegen.
- Der Viewer zeigt nur URLs an, die einem konfigurierten Muster entsprechen.
- `POST /click-data` akzeptiert nur Klicks, deren `url` auf ein konfiguriertes Muster passt
  (sonst `400`).
- `/api/screenshot` und `/api/clicks` sind ebenfalls auf konfigurierte URLs beschränkt
  (sonst `403`); `ALLOW_PRIVATE_URLS` bleibt für öffentliche Deployments aus.
- Mehrere Seiten teilen sich dieselbe SQLite-Datenbank; die Trennung erfolgt über die
  vollständige Seiten-URL. Query-Strings/Hash erzeugen eigene Einträge – für ganze Seiten
  daher `https://domain.tld/*` konfigurieren.

Beispiel `example/sites.json`:

```json
[
  "https://example.com/*",
  "https://shop.example.com/*",
  "http://localhost:8080/*"
]
```

```bash
SITES_FILE=example/sites.json npm start
```

### CORS bei mehreren Seiten

CORS wird vollständig von der App gesteuert, nicht vom Reverse Proxy:

- Ohne `CORS_ORIGINS` werden die Origins **automatisch aus allen `SITES`-Mustern**
  abgeleitet (z. B. `https://example.com`, `https://shop.example.com`). Die App beantwortet
  `OPTIONS /click-data` und `POST /click-data` entsprechend mit passenden
  `Access-Control-Allow-Origin`-Headern.
- Eine neue Seite muss also nur in `SITES`/`SITES_FILE` ergänzt und der Server neu gestartet
  werden; eine separate CORS-Konfiguration ist nicht nötig.
- `CORS_ORIGINS` überschreibt die automatisch abgeleitete Liste (kommagetrennt, oder `*`).
- Der Proxy muss lediglich `Origin`-Header und `OPTIONS`-Requests unverändert durchreichen.
  Im Proxy **keine** `Access-Control-Allow-Origin`-Header setzen – sonst entstehen doppelte
  Header und der Browser blockiert die Anfrage.

## 🔒 HTTPS mit Reverse Proxy

Die App kann unverändert hinter einem TLS-terminierenden Reverse Proxy betrieben werden
(z. B. nginx, Caddy, Traefik). Der Proxy übernimmt HTTPS/Zertifikat, die App lauscht nur lokal
auf HTTP. Wichtig dabei:

- Die App muss unter dem **Wurzelpfad** einer (Sub-)Domain laufen, z. B.
  `https://heatmap.example.com/`. Ein Unterpfad wie `https://example.com/heatmap-app/`
  funktioniert nicht, weil Collector und Viewer absolute Pfade (`/api/...`, `/click-data`,
  `/screenshots/...`) verwenden.
- `HOST=127.0.0.1` (Default) beibehalten, wenn der Proxy auf demselben Host läuft. Der
  App-Port darf nicht direkt aus dem Internet erreichbar sein.
- `TRUST_PROXY` auf die Anzahl der vorgeschalteten Proxies setzen (meist `1`), damit
  Rate-Limiting die echte Client-IP aus `X-Forwarded-For` nutzt statt für alle Besucher
  die Proxy-IP zu verwenden.
- **Authentifizierung aktivieren** (`AUTH_USER`/`AUTH_PASS`) oder im Proxy umsetzen:
  Sobald die App öffentlich per HTTPS erreichbar ist, sind Viewer, APIs und insbesondere
  `/api/screenshot` öffentlich. Bei Auth im Proxy müssen `/collector.js` und `/click-data`
  (inkl. `OPTIONS`-Preflight) ausgenommen werden.
- `CORS_ORIGINS` wird normalerweise nicht gebraucht: Die erlaubten Origins werden automatisch
  aus `SITES`/`SITES_FILE` abgeleitet (siehe unten). Ein expliziter Wert überschreibt das.
- `ALLOW_PRIVATE_URLS` bleibt deaktiviert, solange keine internen Ziele gescreenshottet
  werden sollen (SSRF-Schutz).
- Proxy-Zeitlimits beachten: `/api/screenshot` kann bis zu ~30 s warten (plus Screenshot),
  daher `proxy_read_timeout`/`ProxyTimeout` großzügig setzen (z. B. `90s`).
  Request-Body-Limit mindestens `2m` (`express.json`-Limit ist `1mb`).
- `X-Forwarded-For`, `X-Forwarded-Proto` und `Authorization` an die App durchreichen sowie
  `OPTIONS`-Requests nicht im Proxy abfangen.
- **CORS im Proxy:** keine eigenen CORS-Header setzen und nichts an `Origin`/`OPTIONS`
  verändern – die App beantwortet Preflights anhand der konfigurierten Seiten selbst.
- Der Collector muss auf der getrackten Seite über HTTPS eingebunden werden (sonst
  blockiert der Browser Mixed Content). Der Endpoint wird automatisch aus der Script-URL
  als `https://heatmap.example.com/click-data` abgeleitet.

### Umgebungsvariablen (Beispiel)

```bash
HOST=127.0.0.1
PORT=3000
TRUST_PROXY=1
SITES=https://deine-seite.de/*,https://shop.deine-seite.de/*
AUTH_USER=admin
AUTH_PASS=bitte-sicheres-passwort-setzen
# CORS_ORIGINS nur setzen, wenn die automatische Ableitung aus SITES überschrieben werden soll
# in Containern ggf.:
# PUPPETEER_NO_SANDBOX=1
```

### nginx-Beispiel

```nginx
server {
    listen 80;
    server_name heatmap.example.com;
    return 301 https://$host$request_uri;
}

server {
    listen 443 ssl http2;
    server_name heatmap.example.com;

    ssl_certificate     /etc/ssl/heatmap.example.com.crt;
    ssl_certificate_key /etc/ssl/heatmap.example.com.key;

    client_max_body_size 2m;

    location / {
        proxy_pass http://127.0.0.1:3000;
        proxy_http_version 1.1;
        proxy_set_header Host $host;
        proxy_set_header X-Real-IP $remote_addr;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto $scheme;
        proxy_read_timeout 90s;
        proxy_send_timeout 90s;
    }
}
```

### Apache-Beispiel

Benötigte Module (Debian/Ubuntu):

```bash
a2enmod ssl proxy proxy_http headers
```

```apache
<VirtualHost *:80>
    ServerName heatmap.example.com
    Redirect permanent / https://heatmap.example.com/
</VirtualHost>

<VirtualHost *:443>
    ServerName heatmap.example.com

    SSLEngine on
    SSLCertificateFile    /etc/ssl/certs/heatmap.example.com.crt
    SSLCertificateKeyFile /etc/ssl/private/heatmap.example.com.key

    ProxyPreserveHost On
    ProxyAddHeaders On
    ProxyTimeout 90
    ProxyPass / http://127.0.0.1:3000/ connectiontimeout=5 timeout=90
    ProxyPassReverse / http://127.0.0.1:3000/

    # mindestens 2 MB für den Collector-Batch (express.json-Limit: 1 MB)
    LimitRequestBody 2097152

    # HTTPS-Schema an die App weitergeben (mod_headers)
    RequestHeader set X-Forwarded-Proto "https"
</VirtualHost>
```

Hinweise zu Apache:

- `proxy`/`proxy_http` reichen `Origin`, `Authorization` und `OPTIONS`-Requests automatisch
  durch; `ProxyAddHeaders On` ergänzt `X-Forwarded-For` und `X-Forwarded-Host`.
- **Kein CORS in Apache konfigurieren** (kein `Header set Access-Control-Allow-Origin`) –
  die App liefert die CORS-Header passend zu `SITES`/`CORS_ORIGINS`. Ein zusätzlicher
  Header im Proxy führt zu doppelten Werten, die der Browser ablehnt.
- `RequestHeader set X-Forwarded-Proto "https"` überschreibt ein evtl. vom Client
  mitgesendetes `X-Forwarded-Proto`; `TRUST_PROXY=1` in der App setzen.
- Läuft die App in einem Container, statt `127.0.0.1` den Container-Hostnamen verwenden und
  die App mit `HOST=0.0.0.0` nur im internen Docker-Netz erreichbar machen.
- `LimitRequestBody` begrenzt Request-Bodies auf 2 MB; der Apache-Timeout (`ProxyTimeout 90`)
  deckt den Screenshot-Endpoint ab, der bis zu ~30 s warten kann.

### Caddy-Beispiel (Automatisches TLS via ACME)

```caddyfile
heatmap.example.com {
    reverse_proxy 127.0.0.1:3000
}
```

Caddy setzt `X-Forwarded-For` und `X-Forwarded-Proto` automatisch und besorgt das
TLS-Zertifikat; `TRUST_PROXY=1` wird trotzdem benötigt. Bei zusätzlich vorgeschaltetem
CDN/Proxy die Anzahl der Hops entsprechend erhöhen.

### Collector-Einbindung über HTTPS

```html
<script src="https://heatmap.example.com/collector.js"></script>
```

```html
<script
  src="https://heatmap.example.com/collector.js"
  data-endpoint="https://heatmap.example.com/click-data"
  data-batch-interval="500">
</script>
```

## 📄 Lizenz

MIT