const puppeteer = require("puppeteer");
const path = require("path");
const fs = require("fs");
const crypto = require("crypto");
const dns = require("dns").promises;
const net = require("net");

const SCREENSHOTS_DIR = path.join(__dirname, "..", "public", "screenshots");
const CACHE_MAX_AGE_MS = 60 * 60 * 1000; // 1 Stunde
const ALLOW_PRIVATE_URLS = process.env.ALLOW_PRIVATE_URLS === "1";

// Private/reservierte IP-Bereiche (SSRF-Schutz)
const privateRanges = new net.BlockList();
for (const [addr, prefix] of [
  ["0.0.0.0", 8],
  ["10.0.0.0", 8],
  ["100.64.0.0", 10],
  ["127.0.0.0", 8],
  ["169.254.0.0", 16],
  ["172.16.0.0", 12],
  ["192.0.0.0", 24],
  ["192.0.2.0", 24],
  ["192.168.0.0", 16],
  ["198.18.0.0", 15],
  ["198.51.100.0", 24],
  ["203.0.113.0", 24],
  ["224.0.0.0", 4],
  ["240.0.0.0", 4],
]) {
  privateRanges.addSubnet(addr, prefix, "ipv4");
}
for (const [addr, prefix] of [
  ["::", 128],
  ["::1", 128],
  ["fc00::", 7],
  ["fe80::", 10],
  ["ff00::", 8],
  ["2001:db8::", 32],
  ["64:ff9b::", 96],
]) {
  privateRanges.addSubnet(addr, prefix, "ipv6");
}

function isPrivateIp(ip) {
  const version = net.isIP(ip);
  if (version === 4) return privateRanges.check(ip, "ipv4");
  if (version === 6) {
    const lower = ip.toLowerCase();
    // IPv4-gemappte Adressen (z.B. ::ffff:127.0.0.1) immer blocken
    if (lower.includes(":ffff:")) return true;
    return privateRanges.check(ip, "ipv6");
  }
  return true;
}

function isBlockedHostname(hostname) {
  const host = hostname.toLowerCase();
  return (
    host === "localhost" ||
    host.endsWith(".localhost") ||
    host.endsWith(".local") ||
    host.endsWith(".internal")
  );
}

// Prüft eine URL gegen SSRF (Protokoll, Zugangsdaten, DNS-Auflösung → private IPs)
async function assertUrlAllowed(url) {
  let parsed;
  try {
    parsed = new URL(url);
  } catch {
    throw new Error("Ungültige URL");
  }
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    throw new Error("Nur http- und https-URLs sind erlaubt");
  }
  if (parsed.username || parsed.password) {
    throw new Error("URLs mit Zugangsdaten sind nicht erlaubt");
  }
  if (ALLOW_PRIVATE_URLS) return;

  const hostname = parsed.hostname.replace(/^\[|\]$/g, "").replace(/\.$/, "");
  if (!hostname) throw new Error("Ungültige URL");

  if (net.isIP(hostname)) {
    if (isPrivateIp(hostname)) {
      throw new Error("Interne oder private Ziele sind nicht erlaubt");
    }
    return;
  }
  if (isBlockedHostname(hostname)) {
    throw new Error("Interne oder private Ziele sind nicht erlaubt");
  }

  let records;
  try {
    records = await dns.lookup(hostname, { all: true, verbatim: true });
  } catch {
    throw new Error("Hostname konnte nicht aufgelöst werden");
  }
  if (!records.length) throw new Error("Hostname konnte nicht aufgelöst werden");
  for (const record of records) {
    if (isPrivateIp(record.address)) {
      throw new Error("Interne oder private Ziele sind nicht erlaubt");
    }
  }
}

let browser = null;
let browserPromise = null;

// Stellen Sie sicher, dass das Screenshot-Verzeichnis existiert
if (!fs.existsSync(SCREENSHOTS_DIR)) {
  fs.mkdirSync(SCREENSHOTS_DIR, { recursive: true });
}

function urlToFilename(url) {
  const hash = crypto.createHash("sha256").update(url).digest("hex").substring(0, 16);
  return `${hash}.png`;
}

function isCacheValid(filePath) {
  if (!fs.existsSync(filePath)) return false;
  const stats = fs.statSync(filePath);
  return Date.now() - stats.mtimeMs < CACHE_MAX_AGE_MS;
}

async function getBrowser() {
  if (browser && browser.connected) return browser;
  if (!browserPromise) {
    const args = [];
    if (process.env.PUPPETEER_NO_SANDBOX === "1") {
      args.push("--no-sandbox", "--disable-setuid-sandbox");
    }
    browserPromise = puppeteer
      .launch({ headless: "new", args })
      .then((instance) => {
        browser = instance;
        browserPromise = null;
        instance.on("disconnected", () => {
          if (browser === instance) {
            browser = null;
            browserPromise = null;
            console.warn("[screenshot] Browser-Verbindung getrennt");
          }
        });
        console.log("[screenshot] Browser gestartet");
        return instance;
      })
      .catch((err) => {
        browserPromise = null;
        throw err;
      });
  }
  return browserPromise;
}

async function closeBrowser() {
  const pending = browserPromise ? await browserPromise.catch(() => null) : null;
  const instance = browser || pending;
  browser = null;
  browserPromise = null;
  if (instance) {
    console.log("[screenshot] Browser wird geschlossen");
    try {
      await instance.close();
    } catch (err) {
      console.warn("[screenshot] Fehler beim Schließen des Browsers:", err.message);
    }
  }
}

async function takeScreenshot(url) {
  // Immer vor Cache-Zugriff prüfen (auch gecachte Einträge nur für erlaubte URLs)
  await assertUrlAllowed(url);

  const filename = urlToFilename(url);
  const filePath = path.join(SCREENSHOTS_DIR, filename);

  // Cache-Check
  if (isCacheValid(filePath)) {
    console.log(`[screenshot] Verwende gecachten Screenshot für ${url}`);
    return `/screenshots/${filename}`;
  }

  console.log(`[screenshot] Erstelle Screenshot für ${url}`);
  const b = await getBrowser();
  const page = await b.newPage();
  const tmpPath = `${filePath}.${process.pid}.${crypto.randomBytes(4).toString("hex")}.tmp`;

  try {
    await page.setViewport({ width: 1280, height: 800 });
    await page.setRequestInterception(true);

    // Navigationen (inkl. Redirects) gegen SSRF prüfen; gefährliche Schemata blocken
    page.on("request", (request) => {
      (async () => {
        try {
          const reqUrl = request.url();
          const isNav = request.isNavigationRequest() || request.resourceType() === "document";
          if (isNav) {
            const parsed = new URL(reqUrl);
            if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
              return await request.abort("blockedbyclient");
            }
            await assertUrlAllowed(reqUrl);
          } else if (
            !reqUrl.startsWith("http://") &&
            !reqUrl.startsWith("https://") &&
            !reqUrl.startsWith("data:") &&
            !reqUrl.startsWith("blob:")
          ) {
            return await request.abort("blockedbyclient");
          }
          await request.continue();
        } catch (err) {
          console.warn(`[screenshot] Request blockiert (${request.url()}):`, err.message);
          try {
            await request.abort("blockedbyclient");
          } catch {
            // Request wurde bereits beendet
          }
        }
      })();
    });

    await page.goto(url, { waitUntil: "networkidle0", timeout: 30000 });
    await assertUrlAllowed(page.url());

    // Atomar schreiben, damit parallele Requests keine halben Dateien lesen
    await page.screenshot({ path: tmpPath, fullPage: true });
    await fs.promises.rename(tmpPath, filePath);
    console.log(`[screenshot] Screenshot gespeichert: ${filePath}`);
  } catch (err) {
    console.error(`[screenshot] Fehler bei ${url}:`, err.message);
    await fs.promises.rm(tmpPath, { force: true }).catch(() => {});
    throw err;
  } finally {
    await page.close().catch(() => {});
  }

  return `/screenshots/${filename}`;
}

module.exports = { takeScreenshot, closeBrowser };
