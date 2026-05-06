# 🔥 Heatmap – Click-Tracking & Visualization

Eine leichtgewichtige Heatmap-Bibliothek, die das Klickverhalten von Besuchern auf einer Webseite aufzeichnet und als echte Heatmap visualisiert.

## 🚀 Schnellstart

### 1. Server installieren und starten

```bash
npm install
npm start
```

Der Server läuft unter `http://localhost:3000`.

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
└── clicks.db                # SQLite-Datenbank (auto-erstellt)
```

## 🛠 Features

- **Echte Heatmap-Visualisierung** mit radialen Gradienten und Farbverlauf (blau → grün → gelb → rot)
- **Session-Tracking** via sessionStorage mit UUID
- **Batch-Writes** – Klicks werden im RAM gepuffert und alle 5 Sekunden in SQLite geschrieben
- **Screenshot-Cache** – Screenshots werden 1 Stunde gecached
- **Puppeteer-Browser-Reuse** – Browser-Instanz wird beim Serverstart einmal gestartet
- **Multi-URL-Support** – beliebig viele Seiten parallel tracken, im Viewer per Dropdown wählbar
- **Rate-Limiting** – 120 POST-Requests/Minute
- **Input-Validierung** – x/y auf plausible Werte geprüft
- **CORS-Support** für Cross-Origin-Tracking
- **Graceful Shutdown** – Daten werden bei SIGINT/SIGTERM final in die DB geschrieben
- **Deckkraft-Regler** im Viewer für die Heatmap-Überlagerung

## ⚙️ Konfiguration (Umgebungsvariablen)

| Variable | Default | Beschreibung |
|----------|---------|-------------|
| `PORT` | `3000` | Server-Port |

## 📄 Lizenz

MIT