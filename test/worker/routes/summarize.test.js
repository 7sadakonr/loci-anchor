import test from 'node:test';
import assert from 'node:assert/strict';
import { testServer, postJson } from '../../helpers/test-server.js';
import { register as registerSummarize } from '../../../src/worker/routes/summarize.js';

function seedSession(db, sessionId, slug) {
  db.prepare('INSERT INTO projects (slug, path, git_remote) VALUES (?, NULL, NULL)').run(slug);
  const projectId = db.prepare('SELECT * FROM projects WHERE slug=?').get(slug).id;
  db.prepare('INSERT INTO sessions (id, project_id, started_at, ended_at, summary) VALUES (?, ?, ?, NULL, NULL)').run(
    sessionId,
    projectId,
    new Date().toISOString()
  );
  return projectId;
}

test('POST /session/summarize responds immediately (202) without waiting on claude -p, then stores the summary in the background', async () => {
  const backgroundTasks = [];
  const { server, db } = testServer(registerSummarize, {
    runClaude: async () => {
      await new Promise((resolve) => setTimeout(resolve, 200));
      return 'Requested: X. Completed: Y. Next: Z.';
    },
    backgroundTasks,
  });
  seedSession(db, 's1', 'demo');

  const start = Date.now();
  const res = await postJson(server, '/session/summarize', { sessionId: 's1' });
  const elapsed = Date.now() - start;
  const body = await res.json();

  assert.strictEqual(res.status, 202);
  assert.deepStrictEqual(body, { accepted: true });
  // The response must not wait on the (200ms-simulated) claude -p call —
  // this is what the final review flagged as blocking every turn.
  assert.ok(elapsed < 100, `expected a fast response, took ${elapsed}ms`);

  // The row isn't updated yet...
  assert.strictEqual(db.prepare('SELECT summary FROM sessions WHERE id=?').get('s1').summary, null);

  // ...but it is once the background work this test can observe finishes.
  await Promise.all(backgroundTasks);
  assert.strictEqual(
    db.prepare('SELECT summary FROM sessions WHERE id=?').get('s1').summary,
    'Requested: X. Completed: Y. Next: Z.'
  );
  server.close();
});

test('POST /session/summarize 404s for an unknown session id', async () => {
  const { server, db } = testServer(registerSummarize, { runClaude: async () => 'x' });
  void db;
  const res = await postJson(server, '/session/summarize', { sessionId: 'nope' });
  assert.strictEqual(res.status, 404);
  server.close();
});

test('POST /session/summarize logs (and does not crash the worker) when the background claude -p call rejects', async () => {
  const backgroundTasks = [];
  let logged = false;
  const { server, db } = testServer(registerSummarize, {
    runClaude: async () => { throw new Error('boom'); },
    logFailure: () => { logged = true; },
    backgroundTasks,
  });
  seedSession(db, 's1', 'demo');

  const res = await postJson(server, '/session/summarize', { sessionId: 's1' });
  assert.strictEqual(res.status, 202);

  await Promise.all(backgroundTasks);
  assert.strictEqual(logged, true);
  server.close();
});
