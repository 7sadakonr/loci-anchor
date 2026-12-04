import fs from 'node:fs';
import { DatabaseSync } from 'node:sqlite';

export const CURRENT_SCHEMA_VERSION = 7;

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
  last_used_at TEXT,
  title TEXT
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

-- Vectors for searching by meaning, filled only when a local model is there.
-- One goes with the text it was made from.
CREATE TABLE IF NOT EXISTS embeddings (
  observation_id INTEGER PRIMARY KEY,
  model TEXT,
  text_hash TEXT,
  vector BLOB
);

CREATE TRIGGER IF NOT EXISTS embeddings_ad AFTER DELETE ON observations BEGIN
  DELETE FROM embeddings WHERE observation_id = old.id;
END;
CREATE TRIGGER IF NOT EXISTS embeddings_au AFTER UPDATE OF text, file ON observations BEGIN
  DELETE FROM embeddings WHERE observation_id = old.id;
END;
`;

// The word index reads its text from observations itself; these triggers are
// what keeps the two in step.
const SEARCH_INDEX = {
  observations_fts_ai: `AFTER INSERT ON observations BEGIN
    INSERT INTO observations_fts (rowid, text, keywords, file) VALUES (new.id, new.text, new.keywords, new.file);
  END`,
  observations_fts_ad: `AFTER DELETE ON observations BEGIN
    INSERT INTO observations_fts (observations_fts, rowid, text, keywords, file)
    VALUES ('delete', old.id, old.text, old.keywords, old.file);
  END`,
  observations_fts_au: `AFTER UPDATE OF text, keywords, file ON observations BEGIN
    INSERT INTO observations_fts (observations_fts, rowid, text, keywords, file)
    VALUES ('delete', old.id, old.text, old.keywords, old.file);
    INSERT INTO observations_fts (rowid, text, keywords, file) VALUES (new.id, new.text, new.keywords, new.file);
  END`,
};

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
  // Version 6 adds the word index and vectors, which openDatabase makes for old
  // and new databases alike; only the copy of the file as it was belongs here.
  if (fromVersion < 6) backUp(db, dbPath, fromVersion);
  if (fromVersion < 7) {
    // A database older than 6 was copied above, before anything changed it.
    if (fromVersion === 6) backUp(db, dbPath, fromVersion);
    db.exec('BEGIN IMMEDIATE');
    try {
      const columns = db.prepare('PRAGMA table_info(observations)').all();
      if (!columns.some((c) => c.name === 'title')) db.exec('ALTER TABLE observations ADD COLUMN title TEXT');
      db.exec('COMMIT');
    } catch (err) {
      db.exec('ROLLBACK');
      throw err;
    }
  }
}

/**
 * Makes the word index, or remakes it when a part is missing and writes may
 * have gone by unindexed. A Node without FTS5 does without: search then ranks
 * by words alone, and nothing may be left behind that would make writes fail.
 */
function ensureSearchIndex(db) {
  const names = ['observations_fts', ...Object.keys(SEARCH_INDEX)];
  const present = () =>
    db.prepare(`SELECT COUNT(*) AS c FROM sqlite_master WHERE name IN (${names.map(() => '?').join(', ')})`).get(...names).c;
  try {
    if (present() === names.length) {
      // Fails where the table is there but FTS5 is not.
      db.prepare('SELECT rowid FROM observations_fts LIMIT 0').all();
      return;
    }
    db.exec('BEGIN IMMEDIATE');
    try {
      db.exec(`CREATE VIRTUAL TABLE IF NOT EXISTS observations_fts
        USING fts5(text, keywords, file, content='observations', content_rowid='id', tokenize='trigram')`);
      for (const [name, body] of Object.entries(SEARCH_INDEX)) db.exec(`CREATE TRIGGER IF NOT EXISTS ${name} ${body}`);
      db.exec("INSERT INTO observations_fts (observations_fts) VALUES ('rebuild')");
      db.exec('COMMIT');
    } catch (err) {
      db.exec('ROLLBACK');
      throw err;
    }
  } catch {
    for (const name of Object.keys(SEARCH_INDEX)) db.exec(`DROP TRIGGER IF EXISTS ${name}`);
    return;
  }
  try {
    // Words of a deleted memory are overwritten in the index too (SQLite 3.42+).
    db.exec("INSERT INTO observations_fts (observations_fts, rank) VALUES ('secure-delete', 1)");
  } catch {
    // an older SQLite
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
  copyDatabase(db, backupPath);
}

/** Writes the whole database to a new file only its owner can read. */
export function copyDatabase(db, file) {
  db.prepare('VACUUM INTO ?').run(file);
  ownerOnly(file);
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
  ensureSearchIndex(db);

  return db;
}
