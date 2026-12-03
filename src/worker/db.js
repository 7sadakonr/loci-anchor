import fs from 'node:fs';
import { DatabaseSync } from 'node:sqlite';

export const CURRENT_SCHEMA_VERSION = 5;

const SCHEMA = `
CREATE TABLE IF NOT EXISTS projects (
  id INTEGER PRIMARY KEY,
  slug TEXT UNIQUE,
  path TEXT,
  git_remote TEXT
);

CREATE TABLE IF NOT EXISTS sessions (
  id TEXT PRIMARY KEY,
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
  plan_ref TEXT,
  keywords TEXT,
  importance INTEGER DEFAULT 2,
  provenance TEXT DEFAULT 'tool',
  superseded_by INTEGER,
  superseded_reason TEXT,
  conflicts_with INTEGER,
  seen_count INTEGER DEFAULT 1,
  use_count INTEGER DEFAULT 0,
  last_used_at TEXT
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

CREATE TABLE IF NOT EXISTS signals (
  id INTEGER PRIMARY KEY,
  session_id TEXT,
  ts TEXT,
  kind TEXT,
  text TEXT,
  permission_mode TEXT,
  model TEXT,
  explicit INTEGER DEFAULT 0
);

CREATE TABLE IF NOT EXISTS preferences (
  id INTEGER PRIMARY KEY,
  text TEXT,
  status TEXT,
  first_seen TEXT,
  last_seen TEXT,
  explicit INTEGER DEFAULT 0
);

CREATE TABLE IF NOT EXISTS preference_evidence (
  preference_id INTEGER,
  session_id TEXT,
  PRIMARY KEY (preference_id, session_id)
);

CREATE TABLE IF NOT EXISTS meta (
  key TEXT PRIMARY KEY,
  value TEXT
);
`;

// SCHEMA above always describes the newest version for a new database; each
// case here brings an existing, older one up to it.
function runMigrations(db, fromVersion, dbPath) {
  if (fromVersion < 2) {
    backUp(db, dbPath, fromVersion);
    // IMMEDIATE: a second worker starting at the same moment waits here, then
    // sees the column already added.
    db.exec('BEGIN IMMEDIATE');
    try {
      const columns = db.prepare('PRAGMA table_info(observations)').all();
      if (!columns.some((c) => c.name === 'keywords')) {
        db.exec('ALTER TABLE observations ADD COLUMN keywords TEXT');
      }
      db.exec('COMMIT');
    } catch (err) {
      db.exec('ROLLBACK');
      throw err;
    }
  }
  if (fromVersion < 4) {
    backUp(db, dbPath, fromVersion);
    db.exec('BEGIN IMMEDIATE');
    try {
      for (const table of ['signals', 'preferences']) {
        const columns = db.prepare(`PRAGMA table_info(${table})`).all();
        if (!columns.some((c) => c.name === 'explicit')) {
          db.exec(`ALTER TABLE ${table} ADD COLUMN explicit INTEGER DEFAULT 0`);
        }
      }
      db.exec('COMMIT');
    } catch (err) {
      db.exec('ROLLBACK');
      throw err;
    }
  }
  if (fromVersion < 5) {
    backUp(db, dbPath, fromVersion);
    db.exec('BEGIN IMMEDIATE');
    try {
      const existing = new Set(db.prepare('PRAGMA table_info(observations)').all().map((c) => c.name));
      for (const [name, definition] of MEMORY_QUALITY_COLUMNS) {
        if (!existing.has(name)) db.exec(`ALTER TABLE observations ADD COLUMN ${name} ${definition}`);
      }
      // Until now an instruction was whatever the developer had been recorded
      // as saying, so the ones already kept stay theirs.
      db.exec("UPDATE observations SET provenance='user' WHERE kind='instruction'");
      db.exec('COMMIT');
    } catch (err) {
      db.exec('ROLLBACK');
      throw err;
    }
  }
}

const MEMORY_QUALITY_COLUMNS = [
  ['importance', 'INTEGER DEFAULT 2'],
  ['provenance', "TEXT DEFAULT 'tool'"],
  ['superseded_by', 'INTEGER'],
  ['superseded_reason', 'TEXT'],
  ['conflicts_with', 'INTEGER'],
  ['seen_count', 'INTEGER DEFAULT 1'],
  ['use_count', 'INTEGER DEFAULT 0'],
  ['last_used_at', 'TEXT'],
];

/** Keeps a copy of the database as it was before a migration touched it. */
function backUp(db, dbPath, fromVersion) {
  const backupPath = `${dbPath}.v${fromVersion}.bak`;
  if (dbPath === ':memory:' || fs.existsSync(backupPath)) return;
  db.prepare('VACUUM INTO ?').run(backupPath);
  ownerOnly(backupPath);
}

// Memory holds prompts and tool output, so other accounts get no access.
function ownerOnly(file) {
  try {
    fs.chmodSync(file, 0o600);
  } catch {
    // not there, or a file system without permissions
  }
}

export function openDatabase(path) {
  const db = new DatabaseSync(path);
  if (path !== ':memory:') for (const suffix of ['', '-wal', '-shm']) ownerOnly(path + suffix);
  db.exec('PRAGMA busy_timeout = 2000');
  // Deleted rows (temporary prompt text above all) are overwritten on disk.
  db.exec('PRAGMA secure_delete = ON');
  db.exec(SCHEMA);

  const row = db.prepare("SELECT value FROM meta WHERE key='schema_version'").get();
  if (!row) {
    db.prepare("INSERT INTO meta (key, value) VALUES ('schema_version', ?)").run(
      String(CURRENT_SCHEMA_VERSION)
    );
  } else if (Number(row.value) < CURRENT_SCHEMA_VERSION) {
    runMigrations(db, Number(row.value), path);
    db.prepare("UPDATE meta SET value=? WHERE key='schema_version'").run(
      String(CURRENT_SCHEMA_VERSION)
    );
  }

  return db;
}
