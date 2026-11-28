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

test('POST /session/summarize stores a summary on the session row', async () => {
  const { server, db } = testServer(registerSummarize, {
    runClaude: async () => 'Requested: X. Completed: Y. Next: Z.',
  });
  seedSession(db, 's1', 'demo');

  const res = await postJson(server, '/session/summarize', { sessionId: 's1' });
  const body = await res.json();
  assert.strictEqual(body.summary, 'Requested: X. Completed: Y. Next: Z.');

  const row = db.prepare('SELECT summary FROM sessions WHERE id=?').get('s1');
  assert.strictEqual(row.summary, 'Requested: X. Completed: Y. Next: Z.');
  server.close();
});

test('POST /session/summarize 404s for an unknown session id', async () => {
  const { server, db } = testServer(registerSummarize, { runClaude: async () => 'x' });
  void db;
  const res = await postJson(server, '/session/summarize', { sessionId: 'nope' });
  assert.strictEqual(res.status, 404);
  server.close();
});
