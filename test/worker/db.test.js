import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { openDatabase, CURRENT_SCHEMA_VERSION } from '../../src/worker/db.js';

function tmpDbPath() {
  return path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'loci-db-')), 'memory.db');
}

test('openDatabase creates all five tables and sets schema_version', () => {
  const db = openDatabase(':memory:');
  const tables = db.prepare("SELECT name FROM sqlite_master WHERE type='table'").all().map(r => r.name);
  assert.deepStrictEqual(tables.sort(), ['meta', 'observations', 'projects', 'raw_events', 'sessions'].sort());
  const row = db.prepare("SELECT value FROM meta WHERE key='schema_version'").get();
  assert.strictEqual(Number(row.value), CURRENT_SCHEMA_VERSION);
  db.close();
});

test('openDatabase is idempotent — reopening an existing file does not error or duplicate tables', () => {
  const dbPath = tmpDbPath();
  openDatabase(dbPath).close();
  const db2 = openDatabase(dbPath);
  const count = db2.prepare("SELECT COUNT(*) AS c FROM sqlite_master WHERE type='table'").get().c;
  assert.strictEqual(count, 5);
  db2.close();
});
