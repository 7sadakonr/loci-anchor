import test from 'node:test';
import assert from 'node:assert/strict';
import { testServer, getJson } from '../../helpers/test-server.js';
import { register as registerStats } from '../../../src/worker/routes/stats.js';

test('GET /stats reports worker-up, last capture time, and pending raw_events count', async () => {
  const { server, db } = testServer(registerStats);
  db.prepare('INSERT INTO projects (slug, path, git_remote) VALUES (?, NULL, NULL)').run('demo');
  const projectId = db.prepare('SELECT * FROM projects WHERE slug=?').get('demo').id;
  db.prepare(
    'INSERT INTO raw_events (project_id, session_id, ts, tool_name, payload, compressed) VALUES (?, ?, ?, ?, ?, 0)'
  ).run(projectId, 's1', '2026-11-28T09:00:00.000Z', 'Edit', 'x');

  const res = await getJson(server, '/stats');
  assert.strictEqual(res.workerUp, true);
  assert.strictEqual(res.lastCaptureAt, '2026-11-28T09:00:00.000Z');
  assert.strictEqual(res.pending, 1);
  assert.strictEqual(typeof res.uptimeSeconds, 'number');
  server.close();
});

test('GET /stats on an empty database reports zero pending and a null last capture', async () => {
  const { server } = testServer(registerStats);
  const res = await getJson(server, '/stats');
  assert.strictEqual(res.pending, 0);
  assert.strictEqual(res.lastCaptureAt, null);
  server.close();
});

test('GET /stats counts memories that have no search keywords yet', async () => {
  const { server, db } = testServer(registerStats);
  db.prepare("INSERT INTO observations (text, keywords) VALUES ('a', NULL), ('b', ''), ('c', 'kw')").run();
  assert.strictEqual((await getJson(server, '/stats')).missingKeywords, 2);
  server.close();
});
