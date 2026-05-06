const express = require("express");
const path = require("path");
const rateLimit = require("express-rate-limit");
const db = require("./lib/db");
const { takeScreenshot, closeBrowser } = require("./lib/screenshot");

const app = express();
const PORT = process.env.PORT || 3000;

// ── Middleware ──────────────────────────────────────────────────────

// CORS für das Collector-Snippet (Cross-Origin Tracking)
app.use((req, res, next) => {
  res.header("Access-Control-Allow-Origin", req.headers.origin || "*");
  res.header("Access-Control-Allow-Methods", "GET, POST, OPTIONS");
  res.header("Access-Control-Allow-Headers", "Content-Type");
  if (req.method === "OPTIONS") return res.sendStatus(204);
  next();
});

app.use(express.json({ limit: "1mb" }));
app.use(express.static(path.join(__dirname, "public")));

// Rate-Limiting für Click-Daten (schützt vor Flooding)
const clickLimiter = rateLimit({
  windowMs: 60 * 1000, // 1 Minute
  max: 120, // max 120 Requests/Minute
  standardHeaders: true,
  message: { error: "Zu viele Requests. Bitte langsamer senden." },
});

// ── Click-Puffer (periodischer Batch-Flush in DB) ───────────────────
let clickBuffer = [];
const FLUSH_INTERVAL_MS = 5000;

function flushClickBuffer() {
  if (clickBuffer.length === 0) return;
  const batch = clickBuffer.splice(0, clickBuffer.length);
  try {
    db.insertBatch(batch);
    console.log(`[db] ${batch.length} Klicks in DB geschrieben`);
  } catch (err) {
    console.error("[db] Fehler beim Batch-Insert:", err.message);
    // Lege die Klicks zurück in den Puffer
    clickBuffer = batch.concat(clickBuffer);
  }
}

setInterval(flushClickBuffer, FLUSH_INTERVAL_MS);

// ── Validierung ─────────────────────────────────────────────────────
function validateClickData(data) {
  if (typeof data.x !== "number" || typeof data.y !== "number") return false;
  if (data.x < 0 || data.y < 0) return false;
  if (data.x > 100000 || data.y > 100000) return false; // unrealistische Werte
  if (typeof data.url !== "string" || data.url.length === 0) return false;
  return true;
}

function validateUrl(url) {
  try {
    const parsed = new URL(url);
    return parsed.protocol === "http:" || parsed.protocol === "https:";
  } catch {
    return false;
  }
}

// Prüft, ob eine URL zur Heatmap-Server-eigenen Seite gehört.
// Der Heatmap-Viewer (/heatmap) ist ein reines Analyse-Tool und
// soll keine eigenen Klickdaten sammeln.
function isSelfUrl(url) {
  try {
    const parsed = new URL(url);
    const host = parsed.hostname;
    const selfHosts = ["localhost", "127.0.0.1", "::1"];
    if (!selfHosts.includes(host)) return false; // Externe URL → kein Self
    return true;
  } catch {
    return true; // Bei Parse-Fehler lieber verwerfen
  }
}

// ── API-Routen ──────────────────────────────────────────────────────

// POST /click-data – Klickdaten speichern (Batch-fähig)
app.post("/click-data", clickLimiter, (req, res) => {
  const payload = req.body;

  // Akzeptiere sowohl einzelne Klicks als auch Batches
  const clicks = Array.isArray(payload) ? payload : [payload];

  if (clicks.length === 0) {
    return res.status(400).json({ error: "Leerer Payload" });
  }

  const validClicks = [];
  let rejectedSelf = 0;
  for (const click of clicks) {
    if (!validateClickData(click)) {
      console.warn("[api] Ungültiger Klick verworfen:", click);
      continue;
    }
    // Verwerfe Klicks, die von der Heatmap-eigenen Seite stammen
    // (z.B. /heatmap – das Analyse-Tool soll keine Daten sammeln)
    if (isSelfUrl(click.url)) {
      rejectedSelf++;
      continue;
    }
    validClicks.push({
      url: click.url,
      x: click.x,
      y: click.y,
      pageWidth: click.pageWidth || null,
      pageHeight: click.pageHeight || null,
      viewportWidth: click.viewportWidth || null,
      viewportHeight: click.viewportHeight || null,
      sessionId: click.sessionId || null,
      timestamp: click.timestamp || new Date().toISOString(),
    });
  }

  if (validClicks.length > 0) {
    clickBuffer.push(...validClicks);
  }

  console.log(`[api] ${validClicks.length}/${clicks.length} Klicks akzeptiert${rejectedSelf > 0 ? ` (${rejectedSelf} Self-Klicks verworfen)` : ""} (Puffer: ${clickBuffer.length})`);
  res.sendStatus(200);
});

// GET /api/clicks?url=...&limit=... – Klickdaten abrufen
app.get("/api/clicks", (req, res) => {
  const url = req.query.url;
  const limit = parseInt(req.query.limit, 10) || 50000;

  if (!url) {
    return res.status(400).json({ error: "Query-Parameter 'url' erforderlich" });
  }

  try {
    const clicks = db.getClicksByUrl(url, Math.min(limit, 100000));
    // Flushe den Puffer vor der Abfrage, damit aktuelle Daten enthalten sind
    flushClickBuffer();
    res.json(clicks);
  } catch (err) {
    console.error("[api] Fehler beim Abrufen der Klicks:", err.message);
    res.status(500).json({ error: "Interner Server-Fehler" });
  }
});

// GET /api/urls – Alle vorhandenen URLs mit Klick-Anzahl
app.get("/api/urls", (_req, res) => {
  try {
    // Flushe Puffer, damit aktuelle Counts enthalten sind
    flushClickBuffer();
    const urls = db.getAllUrls();
    res.json(urls);
  } catch (err) {
    console.error("[api] Fehler beim Abrufen der URLs:", err.message);
    res.status(500).json({ error: "Interner Server-Fehler" });
  }
});

// GET /api/screenshot?url=... – Screenshot erstellen/Pfad liefern
app.get("/api/screenshot", async (req, res) => {
  const url = req.query.url;

  if (!url || !validateUrl(url)) {
    return res.status(400).json({ error: "Gültiger Query-Parameter 'url' mit http(s) erforderlich" });
  }

  try {
    const screenshotPath = await takeScreenshot(url);
    res.json({ path: screenshotPath });
  } catch (err) {
    console.error("[api] Screenshot-Fehler:", err.message);
    res.status(500).json({ error: "Screenshot konnte nicht erstellt werden: " + err.message });
  }
});

// GET /heatmap – Heatmap-Viewer ausliefern
app.get("/heatmap", (_req, res) => {
  res.sendFile(path.join(__dirname, "public", "heatmap-viewer.html"));
});

// GET / – Info-Seite
app.get("/", (_req, res) => {
  res.send(`
    <!DOCTYPE html>
    <html lang="de">
    <head>
      <meta charset="UTF-8">
      <title>Heatmap Server</title>
      <style>
        body { font-family: sans-serif; max-width: 700px; margin: 40px auto; padding: 0 20px; color: #333; }
        code { background: #f0f0f0; padding: 2px 6px; border-radius: 4px; font-size: 0.9em; }
        h1 { color: #e94560; }
        a { color: #e94560; }
      </style>
    </head>
    <body>
      <h1>🔥 Heatmap Server v2.0</h1>
      <p>Der Server läuft. Verfügbare Endpunkte:</p>
      <ul>
        <li><a href="/heatmap">/heatmap</a> – Heatmap-Viewer</li>
        <li><code>POST /click-data</code> – Klickdaten sammeln</li>
        <li><code>GET /api/clicks?url=...</code> – Klickdaten als JSON</li>
        <li><code>GET /api/urls</code> – Alle getrackten URLs</li>
        <li><code>GET /api/screenshot?url=...</code> – Screenshot anfordern</li>
      </ul>
      <p>Collector-Snippet: <code><script src="/collector.js"></script></code></p>
    </body>
    </html>
  `);
});

// ── Graceful Shutdown ───────────────────────────────────────────────
async function shutdown(signal) {
  console.log(`\n[server] ${signal} empfangen – Server wird beendet...`);
  flushClickBuffer();
  db.close();
  await closeBrowser();
  process.exit(0);
}

process.on("SIGINT", () => shutdown("SIGINT"));
process.on("SIGTERM", () => shutdown("SIGTERM"));

// ── Server starten ─────────────────────────────────────────────────
app.listen(PORT, () => {
  console.log(`[server] Heatmap-Server läuft unter http://localhost:${PORT}`);
  console.log(`[server] Heatmap-Viewer: http://localhost:${PORT}/heatmap`);
});