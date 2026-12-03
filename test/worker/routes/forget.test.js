import test from 'node:test';
import assert from 'node:assert/strict';
import { testServer, postJson } from '../../helpers/test-server.js';
import { register as registerForget } from '../../../src/worker/routes/forget.js';

test('POST /forget deletes the given observation row', async () => {
  const { server, db } = testServer(registerForget);
  db.prepare('INSERT INTO projects (slug, path, git_remote) VALUES (?, NULL, NULL)').run('demo');
  const projectId = db.prepare('SELECT * FROM projects WHERE slug=?').get('demo').id;
  db.prepare(
    'INSERT INTO observations (project_id, session_id, ts, file, kind, status, source, text, plan_ref) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)'
  ).run(projectId, 's1', new Date().toISOString(), 'f.ts', 'capture', 'open', 'direct', 'x', null);
  const id = db.prepare('SELECT last_insert_rowid() AS id').get().id;

  const res = await postJson(server, '/forget', { id, projectSlug: 'demo' });
  assert.strictEqual(res.status, 200);
  assert.deepStrictEqual(await res.json(), { deleted: true });
  assert.strictEqual(db.prepare('SELECT COUNT(*) AS c FROM observations').get().c, 0);
  server.close();
});

test('POST /forget reports deleted:false for an unknown id (no throw)', async () => {
  const { server } = testServer(registerForget);
  const res = await postJson(server, '/forget', { id: 9999, projectSlug: 'demo' });
  assert.deepStrictEqual(await res.json(), { deleted: false });
  server.close();
});

test('POST /forget leaves other projects alone and requires projectSlug', async () => {
  const { server, db } = testServer(registerForget);
  db.exec("INSERT INTO projects (slug) VALUES ('mine'), ('theirs')");
  db.exec("INSERT INTO observations (project_id, text) VALUES (2, 'keep me')");
  const other = await postJson(server, '/forget', { id: 1, projectSlug: 'mine' });
  assert.deepStrictEqual(await other.json(), { deleted: false });
  assert.strictEqual((await postJson(server, '/forget', { id: 1 })).status, 400);
  assert.strictEqual(db.prepare('SELECT COUNT(*) AS c FROM observations').get().c, 1);
  server.close();
});
