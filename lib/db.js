const Database = require("better-sqlite3");
const path = require("path");

const DB_PATH = path.join(__dirname, "..", "clicks.db");

let db;

function getDb() {
  if (!db) {
    db = new Database(DB_PATH);
    db.pragma("journal_mode = WAL");
    db.pragma("synchronous = NORMAL");
    initSchema();
  }
  return db;
}

function initSchema() {
  db.exec(`
    CREATE TABLE IF NOT EXISTS clicks (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      url TEXT NOT NULL,
      x REAL NOT NULL,
      y REAL NOT NULL,
      page_width INTEGER,
      page_height INTEGER,
      viewport_width INTEGER,
      viewport_height INTEGER,
      session_id TEXT,
      timestamp TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_clicks_url ON clicks(url);
    CREATE INDEX IF NOT EXISTS idx_clicks_timestamp ON clicks(timestamp);
  `);
}

function insertBatch(clicks) {
  const d = getDb();
  const stmt = d.prepare(`
    INSERT INTO clicks (url, x, y, page_width, page_height, viewport_width, viewport_height, session_id, timestamp)
    VALUES (@url, @x, @y, @pageWidth, @pageHeight, @viewportWidth, @viewportHeight, @sessionId, @timestamp)
  `);

  const insertMany = d.transaction((rows) => {
    for (const row of rows) {
      stmt.run(row);
    }
  });

  insertMany(clicks);
}

function getClicksByUrl(url, limit = 50000) {
  const d = getDb();
  const stmt = d.prepare(`
    SELECT
      x,
      y,
      page_width AS pageWidth,
      page_height AS pageHeight,
      viewport_width AS viewportWidth,
      viewport_height AS viewportHeight,
      timestamp
    FROM clicks
    WHERE url = ?
    ORDER BY timestamp DESC
    LIMIT ?
  `);
  return stmt.all(url, limit);
}

function getAllUrls() {
  const d = getDb();
  const stmt = d.prepare(`
    SELECT url, COUNT(*) as count
    FROM clicks
    GROUP BY url
    ORDER BY count DESC
  `);
  return stmt.all();
}

function cleanupOldData(url, maxAgeMs = 30 * 24 * 60 * 60 * 1000) {
  const d = getDb();
  const cutoff = new Date(Date.now() - maxAgeMs).toISOString();
  const stmt = d.prepare(`
    DELETE FROM clicks
    WHERE url = ? AND timestamp < ?
  `);
  const result = stmt.run(url, cutoff);
  return result.changes;
}

function close() {
  if (db) {
    db.close();
    db = null;
  }
}

module.exports = { insertBatch, getClicksByUrl, getAllUrls, cleanupOldData, close };