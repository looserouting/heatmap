const puppeteer = require("puppeteer");
const path = require("path");
const fs = require("fs");
const crypto = require("crypto");

const SCREENSHOTS_DIR = path.join(__dirname, "..", "public", "screenshots");
const CACHE_MAX_AGE_MS = 60 * 60 * 1000; // 1 Stunde

let browser = null;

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
  return (Date.now() - stats.mtimeMs) < CACHE_MAX_AGE_MS;
}

async function getBrowser() {
  if (!browser) {
    browser = await puppeteer.launch({
      headless: "new",
      args: ["--no-sandbox", "--disable-setuid-sandbox"],
    });
    console.log("[screenshot] Browser gestartet");
  }
  return browser;
}

async function takeScreenshot(url) {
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
  await page.setViewport({ width: 1280, height: 800 });

  try {
    await page.goto(url, { waitUntil: "networkidle0", timeout: 30000 });
    await page.screenshot({ path: filePath, fullPage: true });
    console.log(`[screenshot] Screenshot gespeichert: ${filePath}`);
  } catch (err) {
    console.error(`[screenshot] Fehler bei ${url}:`, err.message);
    throw err;
  } finally {
    await page.close();
  }

  return `/screenshots/${filename}`;
}

async function closeBrowser() {
  if (browser) {
    console.log("[screenshot] Browser wird geschlossen");
    await browser.close();
    browser = null;
  }
}

module.exports = { takeScreenshot, closeBrowser };