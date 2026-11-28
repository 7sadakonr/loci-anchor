import { DatabaseSync } from 'node:sqlite';

export const CURRENT_SCHEMA_VERSION = 1;

const SCHEMA = `
CREATE TABLE IF NOT EXISTS projects (
  id INTEGER PRIMARY KEY,
  slug TEXT UNIQUE,
  path TEXT,
  git_remote TEXT
);

CREATE TABLE IF NOT EXISTS sessions (
  id INTEGER PRIMARY KEY,
  project_id INTEGER,
  started_at TEXT,
  ended_at TEXT,
  summary TEXT
);

CREATE TABLE IF NOT EXISTS observations (
  id INTEGER PRIMARY KEY,
  project_id INTEGER,
  session_id INTEGER,
  ts TEXT,
  file TEXT,
  kind TEXT,
  status TEXT,
  source TEXT,
  text TEXT,
  plan_ref TEXT
);

CREATE TABLE IF NOT EXISTS raw_events (
  id INTEGER PRIMARY KEY,
  project_id INTEGER,
  session_id INTEGER,
  ts TEXT,
  tool_name TEXT,
  payload TEXT,
  compressed INTEGER DEFAULT 0
);

CREATE TABLE IF NOT EXISTS meta (
  key TEXT PRIMARY KEY,
  value TEXT
);
`;

// No migrations exist yet at schema version 1. Later tasks add cases here
// (e.g. `if (fromVersion < 2) { db.exec(...); }`) without changing
// openDatabase's shape.
function runMigrations(db, fromVersion) {
  // no-op at v1
}

export function openDatabase(path) {
  const db = new DatabaseSync(path);
  db.exec(SCHEMA);

  const row = db.prepare("SELECT value FROM meta WHERE key='schema_version'").get();
  if (!row) {
    db.prepare("INSERT INTO meta (key, value) VALUES ('schema_version', ?)").run(
      String(CURRENT_SCHEMA_VERSION)
    );
  } else if (Number(row.value) < CURRENT_SCHEMA_VERSION) {
    runMigrations(db, Number(row.value));
    db.prepare("UPDATE meta SET value=? WHERE key='schema_version'").run(
      String(CURRENT_SCHEMA_VERSION)
    );
  }

  return db;
}
