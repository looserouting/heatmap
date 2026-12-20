const express = require("express");
const path = require("path");
const crypto = require("crypto");
const fs = require("fs");
const rateLimit = require("express-rate-limit");
const db = require("./lib/db");
const { takeScreenshot, closeBrowser } = require("./lib/screenshot");

const app = express();

const PORT = parseInt(process.env.PORT, 10) || 3000;
const HOST = process.env.HOST || "127.0.0.1";
const AUTH_USER = process.env.AUTH_USER || "";
const AUTH_PASS = process.env.AUTH_PASS || "";
const AUTH_ENABLED = Boolean(AUTH_USER && AUTH_PASS);
const TRUST_PROXY = process.env.TRUST_PROXY;
const CLICK_RATE_LIMIT = parseInt(process.env.CLICK_RATE_LIMIT, 10) || 120;
const SCREENSHOT_RATE_LIMIT = parseInt(process.env.SCREENSHOT_RATE_LIMIT, 10) || 30;
const FLUSH_INTERVAL_MS = parseInt(process.env.FLUSH_INTERVAL_MS, 10) || 5000;
const MAX_BUFFER_SIZE = parseInt(process.env.MAX_BUFFER_SIZE, 10) || 100000;
const MAX_CLICKS_PER_REQUEST = parseInt(process.env.MAX_CLICKS_PER_REQUEST, 10) || 1000;
const MAX_URL_LENGTH = 2048;
const MAX_COORDINATE = 100000;
const MAX_DIMENSION = 1000000;
const SITES_FILE = process.env.SITES_FILE || "";

// ── Vorab konfigurierte Seiten (Allowlist) ─────────────────────────
function escapeRegex(str) {
  return str.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function compileSitePattern(pattern) {
  if (typeof pattern !== "string") return null;
  const trimmed = pattern.trim();
  if (!trimmed || trimmed.length > MAX_URL_LENGTH) return null;
  if (!/^https?:\/\//i.test(trimmed)) return null;
  let parsed;
  try {
    parsed = new URL(trimmed);
  } catch {
    return null;
  }
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return null;
  // Wildcards nur im Pfad/Query erlauben, nicht im Hostnamen
  if (!parsed.hostname || parsed.hostname.includes("*")) return null;
  if (parsed.username || parsed.password) return null;

  const normalized = parsed.href;
  const regex = new RegExp("^" + normalized.split("*").map(escapeRegex).join(".*") + "$");
  return { pattern: normalized, origin: parsed.origin, regex };
}

function loadConfiguredSites() {
  const rawPatterns = [];

  if (process.env.SITES) {
    rawPatterns.push(
      ...process.env.SITES.split(",").map((s) => s.trim()).filter(Boolean)
    );
  }

  if (SITES_FILE) {
    try {
      const data = JSON.parse(fs.readFileSync(SITES_FILE, "utf8"));
      if (!Array.isArray(data)) {
        throw new Error("JSON muss ein Array von URL-Mustern sein");
      }
      for (const entry of data) {
        if (typeof entry === "string") {
          rawPatterns.push(entry);
        } else if (entry && typeof entry.url === "string") {
          rawPatterns.push(entry.url);
        } else {
          throw new Error("Ungültiger Eintrag in SITES_FILE");
        }
      }
    } catch (err) {
      console.error(`[server] SITES_FILE konnte nicht geladen werden: ${err.message}`);
      process.exit(1);
    }
  }

  const sites = [];
  for (const raw of rawPatterns) {
    const compiled = compileSitePattern(raw);
    if (!compiled) {
      console.error(
        `[server] Ungültiges Site-Muster: "${raw}" (erwartet: http(s)-URL, optional mit *-Wildcard im Pfad)`
      );
      process.exit(1);
    }
    sites.push(compiled);
  }

  if (sites.length === 0) {
    console.error("[server] Keine Seiten konfiguriert. Bitte SITES oder SITES_FILE setzen,");
    console.error('[server] z. B. SITES="https://example.com/*,http://localhost:8080/*"');
    process.exit(1);
  }

  return sites;
}

const configuredSites = loadConfiguredSites();

function isSiteUrlAllowed(url) {
  if (typeof url !== "string") return false;
  return configuredSites.some((site) => site.regex.test(url));
}

if ((AUTH_USER && !AUTH_PASS) || (!AUTH_USER && AUTH_PASS)) {
  console.warn("[server] AUTH_USER und AUTH_PASS müssen gemeinsam gesetzt sein – Auth ist deaktiviert");
}

if (TRUST_PROXY !== undefined) {
  const hops = Number(TRUST_PROXY);
  if (Number.isInteger(hops) && hops >= 0) {
    app.set("trust proxy", hops);
  } else {
    console.warn("[server] TRUST_PROXY muss eine nicht-negative Ganzzahl (Anzahl Proxies) sein");
  }
}

app.disable("x-powered-by");

// ── Sicherheits-Header ─────────────────────────────────────────────
app.use((_req, res, next) => {
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.setHeader("X-Frame-Options", "DENY");
  res.setHeader("Referrer-Policy", "no-referrer");
  next();
});

// ── CORS nur für den Write-Endpoint /click-data ────────────────────
// Die Lese-API (/api/*) ist bewusst same-origin only.
// Ohne CORS_ORIGINS sind automatisch die Origins der konfigurierten
// Seiten (SITES/SITES_FILE) erlaubt; CORS_ORIGINS überschreibt das.
const corsRaw = process.env.CORS_ORIGINS;
const corsExplicit = typeof corsRaw === "string" && corsRaw.trim() !== "";
const corsAllowAll = corsExplicit && corsRaw.trim() === "*";
const corsAllowlist = corsAllowAll
  ? []
  : corsExplicit
    ? corsRaw.split(",").map((s) => s.trim()).filter(Boolean)
    : Array.from(new Set(configuredSites.map((site) => site.origin)));

function isOriginAllowed(req) {
  const origin = req.headers.origin;
  if (!origin) return true; // Nicht-Browser-Clients (curl, Server-zu-Server)
  return corsAllowAll || corsAllowlist.includes(origin);
}

function setCorsHeaders(req, res) {
  const origin = req.headers.origin;
  if (!origin || !isOriginAllowed(req)) return;
  if (corsAllowAll) {
    res.setHeader("Access-Control-Allow-Origin", "*");
  } else {
    res.setHeader("Access-Control-Allow-Origin", origin);
    res.setHeader("Vary", "Origin");
  }
}

app.options("/click-data", (req, res) => {
  if (!isOriginAllowed(req)) {
    return res.status(403).json({ error: "Origin nicht erlaubt" });
  }
  setCorsHeaders(req, res);
  res.setHeader("Access-Control-Allow-Methods", "POST, OPTIONS");
  res.setHeader("Access-Control-Allow-Headers", "Content-Type");
  res.setHeader("Access-Control-Max-Age", "600");
  res.sendStatus(204);
});

// ── Body-Parser ────────────────────────────────────────────────────
app.use(express.json({ limit: "1mb" }));

// ── Optionale HTTP-Basic-Authentifizierung ─────────────────────────
// Schützt Viewer, APIs und Screenshots. Collector und /click-data
// bleiben öffentlich, damit Tracking auf fremden Seiten funktioniert.
function timingSafeEqualStr(a, b) {
  const bufA = Buffer.from(String(a));
  const bufB = Buffer.from(String(b));
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

function checkBasicAuth(req) {
  const header = req.headers.authorization;
  if (!header || !header.startsWith("Basic ")) return false;
  let decoded;
  try {
    decoded = Buffer.from(header.slice(6), "base64").toString("utf8");
  } catch {
    return false;
  }
  const sep = decoded.indexOf(":");
  if (sep < 0) return false;
  const user = decoded.slice(0, sep);
  const pass = decoded.slice(sep + 1);
  return timingSafeEqualStr(user, AUTH_USER) && timingSafeEqualStr(pass, AUTH_PASS);
}

app.use((req, res, next) => {
  if (!AUTH_ENABLED) return next();
  if (req.path === "/collector.js" || req.path === "/click-data") return next();
  if (checkBasicAuth(req)) return next();
  res.setHeader("WWW-Authenticate", 'Basic realm="Heatmap", charset="UTF-8"');
  return res.status(401).json({ error: "Authentifizierung erforderlich" });
});

app.use(express.static(path.join(__dirname, "public")));

// ── Rate-Limiting ──────────────────────────────────────────────────
const clickLimiter = rateLimit({
  windowMs: 60 * 1000,
  limit: CLICK_RATE_LIMIT,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: "Zu viele Requests. Bitte langsamer senden." },
});

const screenshotLimiter = rateLimit({
  windowMs: 60 * 1000,
  limit: SCREENSHOT_RATE_LIMIT,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: "Zu viele Screenshot-Anfragen. Bitte langsamer senden." },
});

// ── Click-Puffer (periodischer Batch-Flush in DB) ──────────────────
let clickBuffer = [];
let shuttingDown = false;

function flushClickBuffer() {
  if (clickBuffer.length === 0) return true;
  const batch = clickBuffer;
  clickBuffer = [];
  try {
    db.insertBatch(batch);
    console.log(`[db] ${batch.length} Klicks in DB geschrieben`);
    return true;
  } catch (err) {
    console.error("[db] Fehler beim Batch-Insert:", err.message);
    // Batch zurücklegen, aber Puffer begrenzen (älteste zuerst verwerfen)
    const merged = batch.concat(clickBuffer);
    if (merged.length > MAX_BUFFER_SIZE) {
      const dropped = merged.length - MAX_BUFFER_SIZE;
      console.error(`[db] Puffer voll – ${dropped} älteste Klicks verworfen`);
      clickBuffer = merged.slice(dropped);
    } else {
      clickBuffer = merged;
    }
    return false;
  }
}

const flushTimer = setInterval(flushClickBuffer, FLUSH_INTERVAL_MS);

// ── Validierung ────────────────────────────────────────────────────
function validateUrl(url) {
  if (typeof url !== "string" || url.length === 0 || url.length > MAX_URL_LENGTH) {
    return false;
  }
  try {
    const parsed = new URL(url);
    return parsed.protocol === "http:" || parsed.protocol === "https:";
  } catch {
    return false;
  }
}

function finiteNumber(value, max) {
  if (typeof value !== "number" || !Number.isFinite(value)) return null;
  if (value < 0 || value > max) return null;
  return value;
}

function sanitizeClick(data) {
  if (!data || typeof data !== "object" || Array.isArray(data)) return null;

  const x = finiteNumber(data.x, MAX_COORDINATE);
  const y = finiteNumber(data.y, MAX_COORDINATE);
  if (x === null || y === null) return null;

  if (!validateUrl(data.url) || !isSiteUrlAllowed(data.url)) return null;

  const sessionId =
    typeof data.sessionId === "string" && data.sessionId.length > 0 && data.sessionId.length <= 128
      ? data.sessionId
      : null;

  return {
    url: data.url,
    x,
    y,
    pageWidth: finiteNumber(data.pageWidth, MAX_DIMENSION),
    pageHeight: finiteNumber(data.pageHeight, MAX_DIMENSION),
    viewportWidth: finiteNumber(data.viewportWidth, MAX_DIMENSION),
    viewportHeight: finiteNumber(data.viewportHeight, MAX_DIMENSION),
    sessionId,
    // Timestamp bewusst serverseitig setzen, damit er nicht manipulierbar ist
    timestamp: new Date().toISOString(),
  };
}

// ── API-Routen ──────────────────────────────────────────────────────

// POST /click-data – Klickdaten speichern (Batch-fähig)
app.post("/click-data", clickLimiter, (req, res) => {
  if (shuttingDown) {
    return res.status(503).json({ error: "Server wird beendet" });
  }
  if (!isOriginAllowed(req)) {
    return res.status(403).json({ error: "Origin nicht erlaubt" });
  }
  setCorsHeaders(req, res);

  const payload = req.body;
  const clicks = Array.isArray(payload) ? payload : [payload];

  if (clicks.length === 0) {
    return res.status(400).json({ error: "Leerer Payload" });
  }
  if (clicks.length > MAX_CLICKS_PER_REQUEST) {
    return res.status(413).json({ error: "Zu viele Klicks pro Request" });
  }

  const validClicks = [];
  let rejected = 0;
  for (const click of clicks) {
    const sanitized = sanitizeClick(click);
    if (!sanitized) {
      rejected++;
      continue;
    }
    validClicks.push(sanitized);
  }

  if (validClicks.length === 0) {
    console.warn(`[api] ${rejected}/${clicks.length} Klicks ungültig – Request verworfen`);
    return res.status(400).json({ error: "Keine gültigen Klickdaten" });
  }

  if (validClicks.length > MAX_BUFFER_SIZE - clickBuffer.length) {
    return res.status(503).json({ error: "Serverpuffer voll, bitte später erneut versuchen" });
  }

  clickBuffer.push(...validClicks);

  console.log(
    `[api] ${validClicks.length}/${clicks.length} Klicks akzeptiert` +
      (rejected > 0 ? ` (${rejected} ungültig verworfen)` : "") +
      ` (Puffer: ${clickBuffer.length})`
  );
  res.sendStatus(200);
});

// GET /api/clicks?url=...&limit=... – Klickdaten abrufen
app.get("/api/clicks", (req, res) => {
  const url = req.query.url;
  if (typeof url !== "string" || url.length === 0) {
    return res.status(400).json({ error: "Query-Parameter 'url' erforderlich" });
  }
  if (!isSiteUrlAllowed(url)) {
    return res.status(403).json({ error: "URL ist nicht als Site konfiguriert" });
  }

  let limit = parseInt(req.query.limit, 10);
  if (!Number.isFinite(limit)) limit = 50000;
  limit = Math.min(Math.max(limit, 1), 100000);

  try {
    // Puffer zuerst flushen, damit aktuelle Daten enthalten sind
    flushClickBuffer();
    const clicks = db.getClicksByUrl(url, limit);
    res.json(clicks);
  } catch (err) {
    console.error("[api] Fehler beim Abrufen der Klicks:", err.message);
    res.status(500).json({ error: "Interner Server-Fehler" });
  }
});

// GET /api/urls – Alle vorhandenen URLs mit Klick-Anzahl
app.get("/api/urls", (_req, res) => {
  try {
    flushClickBuffer();
    const urls = db.getAllUrls().filter((entry) => isSiteUrlAllowed(entry.url));
    const known = new Set(urls.map((entry) => entry.url));
    // Exakt konfigurierte Seiten auch ohne Klicks anzeigen
    for (const site of configuredSites) {
      if (!site.pattern.includes("*") && !known.has(site.pattern)) {
        urls.push({ url: site.pattern, count: 0 });
      }
    }
    urls.sort((a, b) => b.count - a.count);
    res.json(urls);
  } catch (err) {
    console.error("[api] Fehler beim Abrufen der URLs:", err.message);
    res.status(500).json({ error: "Interner Server-Fehler" });
  }
});

// GET /api/screenshot?url=... – Screenshot erstellen/Pfad liefern
app.get("/api/screenshot", screenshotLimiter, async (req, res) => {
  const url = req.query.url;

  if (typeof url !== "string" || !validateUrl(url)) {
    return res.status(400).json({
      error: "Gültiger Query-Parameter 'url' mit http(s) erforderlich",
    });
  }
  if (!isSiteUrlAllowed(url)) {
    return res.status(403).json({ error: "URL ist nicht als Site konfiguriert" });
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

// ── Zentraler Error-Handler (kein Stacktrace-Leak) ────────────────
app.use((err, req, res, next) => {
  if (res.headersSent) return next(err);
  if (err && (err.type === "entity.parse.failed" || (err instanceof SyntaxError && err.status === 400))) {
    return res.status(400).json({ error: "Ungültiges JSON" });
  }
  if (err && err.type === "entity.too.large") {
    return res.status(413).json({ error: "Payload zu groß" });
  }
  console.error("[server] Unbehandelter Fehler:", err && err.message);
  res.status(500).json({ error: "Interner Server-Fehler" });
});

// ── Graceful Shutdown ───────────────────────────────────────────────
async function shutdown(signal) {
  if (shuttingDown) return;
  shuttingDown = true;
  console.log(`\n[server] ${signal} empfangen – Server wird beendet...`);

  clearInterval(flushTimer);
  const forceTimer = setTimeout(() => {
    console.error("[server] Shutdown-Timeout – erzwinge Beenden");
    process.exit(1);
  }, 10000);
  if (typeof forceTimer.unref === "function") forceTimer.unref();

  // Laufende Requests abschließen, keine neuen Verbindungen annehmen
  await new Promise((resolve) => {
    server.close(() => resolve());
    if (typeof server.closeIdleConnections === "function") server.closeIdleConnections();
  });

  // Erst Daten flushen, dann DB schließen (Reihenfolge ist entscheidend)
  if (!flushClickBuffer()) {
    console.error(
      `[server] Achtung: ${clickBuffer.length} Klicks konnten beim Shutdown nicht gespeichert werden`
    );
  }
  try {
    db.close();
  } catch (err) {
    console.error("[server] Fehler beim Schließen der DB:", err.message);
  }
  try {
    await closeBrowser();
  } catch (err) {
    console.error("[server] Fehler beim Schließen des Browsers:", err.message);
  }

  clearTimeout(forceTimer);
  process.exit(0);
}

process.on("SIGINT", () => shutdown("SIGINT"));
process.on("SIGTERM", () => shutdown("SIGTERM"));

// ── Server starten ─────────────────────────────────────────────────
const server = app.listen(PORT, HOST, () => {
  const displayHost = HOST === "127.0.0.1" || HOST === "::1" ? "localhost" : HOST;
  console.log(`[server] Heatmap-Server läuft unter http://${displayHost}:${PORT} (Bind: ${HOST})`);
  console.log(`[server] Heatmap-Viewer: http://${displayHost}:${PORT}/heatmap`);
  console.log(`[server] Konfigurierte Seiten: ${configuredSites.map((s) => s.pattern).join(", ")}`);
  if (AUTH_ENABLED) {
    console.log("[server] HTTP-Basic-Auth ist aktiviert");
  } else if (HOST !== "127.0.0.1" && HOST !== "::1" && HOST !== "localhost") {
    console.warn(
      "[server] Warnung: Server ist nicht nur auf Loopback gebunden und es ist keine Auth konfiguriert (AUTH_USER/AUTH_PASS)."
    );
  }
});

server.on("error", (err) => {
  console.error("[server] Startfehler:", err.message);
  process.exit(1);
});
