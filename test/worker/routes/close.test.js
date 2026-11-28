import test from 'node:test';
import assert from 'node:assert/strict';
import { testServer, postJson } from '../../helpers/test-server.js';
import { register as registerClose } from '../../../src/worker/routes/close.js';

function seedSession(db, sessionId, slug) {
  db.prepare('INSERT INTO projects (slug, path, git_remote) VALUES (?, NULL, NULL)').run(slug);
  const projectId = db.prepare('SELECT * FROM projects WHERE slug=?').get(slug).id;
  db.prepare('INSERT INTO sessions (id, project_id, started_at, ended_at, summary) VALUES (?, ?, ?, NULL, NULL)').run(
    sessionId,
    projectId,
    new Date().toISOString()
  );
}

test('POST /session/close sets ended_at on the session row', async () => {
  const { server, db } = testServer(registerClose);
  seedSession(db, 's1', 'demo');

  const res = await postJson(server, '/session/close', { sessionId: 's1' });
  assert.strictEqual(res.status, 204);

  const row = db.prepare('SELECT ended_at FROM sessions WHERE id=?').get('s1');
  assert.ok(row.ended_at);
  server.close();
});

test('POST /session/close is a no-op for an unknown session id (no throw, no row created)', async () => {
  const { server, db } = testServer(registerClose);
  const res = await postJson(server, '/session/close', { sessionId: 'nope' });
  assert.strictEqual(res.status, 204);
  assert.strictEqual(db.prepare('SELECT COUNT(*) AS c FROM sessions').get().c, 0);
  server.close();
});
