import test from 'node:test';
import assert from 'node:assert/strict';
import { testServer, postJson } from '../../helpers/test-server.js';
import { register as registerCompress } from '../../../src/worker/routes/compress.js';

test('POST /compress forces an immediate compression pass for the named project', async () => {
  const fakeClaude = async () => JSON.stringify({
    observations: [{ file: 'f.ts', kind: 'capture', status: 'open', source: 'direct', text: 'manually compressed', planRef: null }],
  });
  const { server, db } = testServer(registerCompress, { runClaude: fakeClaude });
  db.prepare('INSERT INTO projects (slug, path, git_remote) VALUES (?, NULL, NULL)').run('demo');
  const projectId = db.prepare('SELECT * FROM projects WHERE slug=?').get('demo').id;
  db.prepare(
    'INSERT INTO raw_events (project_id, session_id, ts, tool_name, payload, compressed) VALUES (?, ?, ?, ?, ?, 0)'
  ).run(projectId, 's1', new Date().toISOString(), 'Edit', 'x');

  const res = await postJson(server, '/compress', { projectSlug: 'demo' });
  const body = await res.json();
  assert.strictEqual(body.compressed, 1);
  assert.strictEqual(db.prepare('SELECT COUNT(*) AS c FROM observations').get().c, 1);
  server.close();
});

test('POST /compress is a no-op (compressed: 0) for an unknown project slug', async () => {
  const { server } = testServer(registerCompress, { runClaude: async () => '{}' });
  const res = await postJson(server, '/compress', { projectSlug: 'nope' });
  const body = await res.json();
  assert.strictEqual(body.compressed, 0);
  server.close();
});

test('POST /compress with background:true answers before claude finishes', async () => {
  let release;
  const backgroundTasks = [];
  const { server, db } = testServer(registerCompress, {
    runClaude: () => new Promise((resolve) => { release = resolve; }),
    backgroundTasks,
  });
  db.prepare("INSERT INTO projects (slug) VALUES ('demo')").run();
  db.prepare("INSERT INTO raw_events (project_id, session_id, ts, tool_name, payload) VALUES (1, 's', '', 'Edit', 'x')").run();

  const res = await postJson(server, '/compress', { projectSlug: 'demo', background: true });
  assert.strictEqual(res.status, 202);
  await new Promise((resolve) => setImmediate(resolve));
  release('{"observations":[]}');
  await Promise.all(backgroundTasks);
  server.close();
});
