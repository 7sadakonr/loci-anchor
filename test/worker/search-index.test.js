import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { openDatabase, CURRENT_SCHEMA_VERSION } from '../../src/worker/db.js';
import { seed } from '../helpers/seed.js';

const TRIGGERS = ['observations_fts_ai', 'observations_fts_ad', 'observations_fts_au'];

const tmpDbPath = () => path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'loci-fts-')), 'memory.db');
const matching = (db, term) =>
  db.prepare('SELECT rowid FROM observations_fts WHERE observations_fts MATCH ? ORDER BY rowid').all(`"${term}"`).map((r) => r.rowid);
const checkIntegrity = (db) => db.exec("INSERT INTO observations_fts(observations_fts, rank) VALUES('integrity-check', 1)");
const triggers = (db) => db.prepare("SELECT name FROM sqlite_master WHERE type='trigger'").all().map((r) => r.name);
const embeddingIds = (db) => db.prepare('SELECT observation_id AS id FROM embeddings ORDER BY observation_id').all().map((r) => r.id);
const embed = (db, id) =>
  db.prepare('INSERT INTO embeddings (observation_id, model, text_hash, vector) VALUES (?, ?, ?, ?)').run(id, 'm', 'h', new Uint8Array(8));

/** A database as 0.12.x created it: schema version 5. */
function createV5Database(dbPath) {
  const db = new DatabaseSync(dbPath);
  db.exec(`CREATE TABLE projects (id INTEGER PRIMARY KEY, slug TEXT UNIQUE, path TEXT, git_remote TEXT);
    CREATE TABLE observations (id INTEGER PRIMARY KEY, project_id INTEGER, session_id INTEGER, ts TEXT,
    file TEXT, kind TEXT, status TEXT, source TEXT, text TEXT, plan_ref TEXT, keywords TEXT,
    importance INTEGER DEFAULT 2, provenance TEXT DEFAULT 'tool', superseded_by INTEGER, superseded_reason TEXT,
    conflicts_with INTEGER, seen_count INTEGER DEFAULT 1, use_count INTEGER DEFAULT 0, last_used_at TEXT);
    CREATE TABLE meta (key TEXT PRIMARY KEY, value TEXT);
    INSERT INTO meta VALUES ('schema_version', '5');
    INSERT INTO projects (id, slug) VALUES (1, 'demo');
    INSERT INTO observations (project_id, ts, kind, status, text, keywords) VALUES
      (1, '2026-01-01T00:00:00.000Z', 'capture', 'open', 'ย้ายฐานข้อมูลไปใช้ SQLite', 'database, migration');`);
  db.close();
}

test('a new database indexes memories as they are written, edited and deleted', () => {
  const db = openDatabase(':memory:');
  const id = seed(db, { text: 'session tokens expire after an hour', file: 'src/auth.js', keywords: 'login, ล็อกอิน' });
  assert.deepStrictEqual(matching(db, 'tokens'), [id]);
  assert.deepStrictEqual(matching(db, 'ล็อกอิน'), [id]);
  assert.deepStrictEqual(matching(db, 'auth.js'), [id]);

  db.prepare('UPDATE observations SET text=? WHERE id=?').run('refresh cookies instead', id);
  assert.deepStrictEqual(matching(db, 'tokens'), []);
  assert.deepStrictEqual(matching(db, 'cookies'), [id]);
  db.prepare('UPDATE observations SET keywords=? WHERE id=?').run('browser', id);
  assert.deepStrictEqual(matching(db, 'ล็อกอิน'), []);
  db.prepare('UPDATE observations SET use_count=5 WHERE id=?').run(id);
  checkIntegrity(db);

  db.prepare('DELETE FROM observations WHERE id=?').run(id);
  assert.deepStrictEqual(matching(db, 'cookies'), []);
  checkIntegrity(db);
  db.close();
});

test('a version 5 database gets its old memories indexed, with a backup', () => {
  const dbPath = tmpDbPath();
  createV5Database(dbPath);
  const db = openDatabase(dbPath);
  assert.strictEqual(CURRENT_SCHEMA_VERSION, 6);
  assert.strictEqual(db.prepare("SELECT value FROM meta WHERE key='schema_version'").get().value, '6');
  assert.deepStrictEqual(matching(db, 'ฐานข้อมูล'), [1]);
  assert.deepStrictEqual(matching(db, 'migration'), [1]);
  checkIntegrity(db);
  db.close();

  const backup = new DatabaseSync(`${dbPath}.v5.bak`);
  assert.strictEqual(backup.prepare('SELECT COUNT(*) AS c FROM observations').get().c, 1);
  assert.strictEqual(backup.prepare("SELECT COUNT(*) AS c FROM sqlite_master WHERE name='observations_fts'").get().c, 0);
  backup.close();
});

test('an index that missed writes is rebuilt when the database is opened again', () => {
  const dbPath = tmpDbPath();
  let db = openDatabase(dbPath);
  db.exec(TRIGGERS.map((name) => `DROP TRIGGER ${name};`).join(''));
  const id = seed(db, { text: 'written while nothing was indexing' });
  db.close();

  db = openDatabase(dbPath);
  for (const name of TRIGGERS) assert.ok(triggers(db).includes(name), name);
  assert.deepStrictEqual(matching(db, 'indexing'), [id]);
  checkIntegrity(db);
  db.close();
});

test('a stored vector goes when its memory is edited or deleted, and only then', () => {
  const db = openDatabase(':memory:');
  const [edited, moved, deleted, kept] = ['one', 'two', 'three', 'four'].map((text) => seed(db, { text }));
  for (const id of [edited, moved, deleted, kept]) embed(db, id);
  db.prepare("UPDATE observations SET text='uno' WHERE id=?").run(edited);
  db.prepare("UPDATE observations SET file='elsewhere.js' WHERE id=?").run(moved);
  db.prepare('DELETE FROM observations WHERE id=?').run(deleted);
  db.prepare("UPDATE observations SET keywords='k', use_count=1 WHERE id=?").run(kept);
  assert.deepStrictEqual(embeddingIds(db), [kept]);
  db.close();
});
