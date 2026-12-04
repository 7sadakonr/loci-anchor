import test from 'node:test';
import { DatabaseSync } from 'node:sqlite';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { openDatabase, CURRENT_SCHEMA_VERSION } from '../../src/worker/db.js';
import { createApp, buildServer } from '../../src/worker/server.js';
import { register as registerContext } from '../../src/worker/routes/context.js';
import { renderBanner } from '../../src/hooks/lib/banner.js';
import { TOKEN_HEADER } from '../../src/hooks/lib/token.js';

function tmpDbPath() {
  return path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'loci-db-')), 'memory.db');
}

test('openDatabase creates all the tables and sets schema_version', () => {
  const db = openDatabase(':memory:');
  const tables = db.prepare("SELECT name FROM sqlite_master WHERE type='table'").all().map(r => r.name);
  assert.deepStrictEqual(
    tables.sort(),
    ['embeddings', 'meta', 'observations', 'observations_fts', 'observations_fts_config', 'observations_fts_data',
      'observations_fts_docsize', 'observations_fts_idx', 'preference_evidence', 'preferences', 'projects', 'raw_events',
      'sessions', 'signals']
  );
  const row = db.prepare("SELECT value FROM meta WHERE key='schema_version'").get();
  assert.strictEqual(Number(row.value), CURRENT_SCHEMA_VERSION);
  db.close();
});

test('openDatabase is idempotent — reopening an existing file does not error or duplicate tables', () => {
  const dbPath = tmpDbPath();
  const tables = (db) => db.prepare("SELECT COUNT(*) AS c FROM sqlite_master WHERE type='table'").get().c;
  const db1 = openDatabase(dbPath);
  const created = tables(db1);
  db1.close();
  const db2 = openDatabase(dbPath);
  assert.strictEqual(tables(db2), created);
  db2.close();
});

/** A database as 0.2.x created it: schema version 1, no keywords column. */
function createV1Database(dbPath) {
  const db = new DatabaseSync(dbPath);
  db.exec(`CREATE TABLE observations (id INTEGER PRIMARY KEY, project_id INTEGER, session_id INTEGER, ts TEXT,
    file TEXT, kind TEXT, status TEXT, source TEXT, text TEXT, plan_ref TEXT);
    CREATE TABLE meta (key TEXT PRIMARY KEY, value TEXT);
    INSERT INTO meta VALUES ('schema_version', '1');
    INSERT INTO observations (project_id, text) VALUES (1, 'kept across upgrade');`);
  db.close();
}

const columns = (db) => db.prepare('PRAGMA table_info(observations)').all().map((c) => c.name);

test('openDatabase upgrades a v1 database without losing data, after backing it up', () => {
  const dbPath = tmpDbPath();
  createV1Database(dbPath);

  const db = openDatabase(dbPath);
  assert.ok(columns(db).includes('keywords'));
  assert.strictEqual(db.prepare('SELECT text FROM observations').get().text, 'kept across upgrade');
  assert.strictEqual(db.prepare("SELECT value FROM meta WHERE key='schema_version'").get().value, String(CURRENT_SCHEMA_VERSION));
  db.close();

  const backup = new DatabaseSync(`${dbPath}.v1.bak`);
  assert.ok(!columns(backup).includes('keywords'));
  assert.strictEqual(backup.prepare('SELECT COUNT(*) AS c FROM observations').get().c, 1);
  backup.close();

  assert.doesNotThrow(() => openDatabase(dbPath).close());
});

test('openDatabase gives a new database the keywords column and makes no backup', () => {
  const dbPath = tmpDbPath();
  const db = openDatabase(dbPath);
  assert.ok(columns(db).includes('keywords'));
  db.close();
  assert.strictEqual(fs.existsSync(`${dbPath}.v1.bak`), false);
});

test('openDatabase overwrites deleted content, so removed prompts do not linger in the file', () => {
  assert.strictEqual(openDatabase(':memory:').prepare('PRAGMA secure_delete').get().secure_delete, 1);
});

test('a version 3 database gains the explicit columns and keeps its rows', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'loci-v3-'));
  const file = path.join(dir, 'memory.db');
  const old = new DatabaseSync(file);
  old.exec(`
    CREATE TABLE meta (key TEXT PRIMARY KEY, value TEXT);
    INSERT INTO meta VALUES ('schema_version', '3');
    CREATE TABLE signals (id INTEGER PRIMARY KEY, session_id TEXT, ts TEXT, kind TEXT, text TEXT, permission_mode TEXT, model TEXT);
    CREATE TABLE preferences (id INTEGER PRIMARY KEY, text TEXT, status TEXT, first_seen TEXT, last_seen TEXT);
    INSERT INTO preferences (text, status) VALUES ('Plans first', 'approved');
  `);
  old.close();
  const db = openDatabase(file);
  assert.strictEqual(db.prepare('SELECT explicit FROM preferences').get().explicit, 0);
  assert.ok(db.prepare('PRAGMA table_info(signals)').all().some((c) => c.name === 'explicit'));
  db.close();
});

const MEMORY_QUALITY_COLUMNS = [
  'importance', 'provenance', 'superseded_by', 'superseded_reason', 'conflicts_with', 'seen_count', 'use_count', 'last_used_at',
];

/** A database as 0.11.x created it: schema version 4. */
function createV4Database(dbPath) {
  const db = new DatabaseSync(dbPath);
  db.exec(`CREATE TABLE projects (id INTEGER PRIMARY KEY, slug TEXT UNIQUE, path TEXT, git_remote TEXT);
    CREATE TABLE observations (id INTEGER PRIMARY KEY, project_id INTEGER, session_id INTEGER, ts TEXT,
    file TEXT, kind TEXT, status TEXT, source TEXT, text TEXT, plan_ref TEXT, keywords TEXT);
    CREATE TABLE meta (key TEXT PRIMARY KEY, value TEXT);
    INSERT INTO meta VALUES ('schema_version', '4');
    INSERT INTO projects (id, slug) VALUES (1, 'demo');
    INSERT INTO observations (project_id, ts, kind, status, text) VALUES
      (1, '2026-01-01T00:00:00.000Z', 'instruction', 'open', 'Always run the tests'),
      (1, '2026-01-02T00:00:00.000Z', 'decision', 'resolved', 'Cookies replaced JWT');`);
  db.close();
}

test('a version 4 database gains the memory quality columns, keeping its rows and a backup', () => {
  const dbPath = tmpDbPath();
  createV4Database(dbPath);

  const db = openDatabase(dbPath);
  for (const column of MEMORY_QUALITY_COLUMNS) assert.ok(columns(db).includes(column), column);
  const rows = db.prepare('SELECT * FROM observations ORDER BY id').all();
  assert.deepStrictEqual(rows.map((r) => r.provenance), ['user', 'tool']);
  assert.deepStrictEqual(rows.map((r) => r.importance), [2, 2]);
  assert.deepStrictEqual(rows.map((r) => r.seen_count), [1, 1]);
  assert.deepStrictEqual(rows.map((r) => r.use_count), [0, 0]);
  assert.deepStrictEqual(rows.map((r) => r.superseded_by), [null, null]);
  db.close();

  const backup = new DatabaseSync(`${dbPath}.v4.bak`);
  assert.strictEqual(backup.prepare('SELECT COUNT(*) AS c FROM observations').get().c, 2);
  assert.ok(!columns(backup).includes('provenance'));
  backup.close();
});

test('a new database has the memory quality columns', () => {
  const db = openDatabase(':memory:');
  for (const column of MEMORY_QUALITY_COLUMNS) assert.ok(columns(db).includes(column), column);
  db.close();
});

test('instructions kept before the upgrade are still given to Claude after it', async (t) => {
  const dbPath = tmpDbPath();
  createV4Database(dbPath);
  const db = openDatabase(dbPath);
  const app = createApp();
  registerContext(app);
  const server = buildServer(app, db, { token: 'test-token' });
  server.listen(0);
  t.after(() => {
    server.close();
    db.close();
  });

  const res = await fetch(`http://127.0.0.1:${server.address().port}/context?projectSlug=demo`, {
    headers: { [TOKEN_HEADER]: 'test-token' },
  });
  const { instructions } = await res.json();
  assert.deepStrictEqual(instructions.map((o) => o.text), ['Always run the tests']);
  assert.match(renderBanner([], { instructions }).additionalContext, /Always run the tests/);
});

test('openDatabase gives a version 6 database the title column, after backing it up', () => {
  const dbPath = tmpDbPath();
  const old = openDatabase(dbPath);
  old.exec("ALTER TABLE observations DROP COLUMN title; UPDATE meta SET value='6' WHERE key='schema_version'");
  old.prepare("INSERT INTO observations (project_id, text) VALUES (1, 'kept')").run();
  old.close();

  const db = openDatabase(dbPath);
  assert.deepStrictEqual({ ...db.prepare('SELECT text, title FROM observations').get() }, { text: 'kept', title: null });
  assert.ok(fs.existsSync(`${dbPath}.v6.bak`));
  db.close();
});
