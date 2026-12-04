import test from 'node:test';
import assert from 'node:assert/strict';
import { testServer, postJson } from '../../helpers/test-server.js';
import { seed } from '../../helpers/seed.js';
import { register } from '../../../src/worker/routes/project.js';

function fill(db, slug, sessionId) {
  seed(db, { slug, session_id: sessionId, text: `${slug} memory` });
  const { id } = db.prepare('SELECT id FROM projects WHERE slug=?').get(slug);
  db.prepare('INSERT INTO sessions (id, project_id) VALUES (?, ?)').run(sessionId, id);
  db.prepare('INSERT INTO raw_events (project_id, session_id, payload) VALUES (?, ?, ?)').run(id, sessionId, 'p');
  db.prepare('INSERT INTO signals (session_id, text) VALUES (?, ?)').run(sessionId, 'said');
}

const count = (db, table) => db.prepare(`SELECT COUNT(*) AS c FROM ${table}`).get().c;

test('POST /project/delete removes that project and everything in it, and nothing else', async () => {
  const { server, db } = testServer(register);
  fill(db, 'gone', 's-gone');
  fill(db, 'kept', 's-kept');
  db.exec("INSERT INTO preferences (id, text, status) VALUES (1, 'habit', 'active')");
  db.exec("INSERT INTO preference_evidence (preference_id, session_id) VALUES (1, 's-gone')");

  const res = await postJson(server, '/project/delete', { projectSlug: 'gone' });
  assert.strictEqual(res.status, 200);
  assert.deepStrictEqual(await res.json(), { deleted: true, observations: 1, sessions: 1, events: 1 });

  assert.deepStrictEqual(db.prepare('SELECT slug FROM projects').all().map((r) => r.slug), ['kept']);
  assert.deepStrictEqual(db.prepare('SELECT text FROM observations').all().map((r) => r.text), ['kept memory']);
  for (const table of ['sessions', 'raw_events', 'signals']) assert.strictEqual(count(db, table), 1, table);
  // habits are shared by every project, so they stay
  assert.strictEqual(count(db, 'preferences'), 1);
  assert.strictEqual(count(db, 'preference_evidence'), 1);
  server.close();
});

test('POST /project/delete says so for an unknown project and requires a slug and the token', async () => {
  const { server, db, baseUrl } = testServer(register);
  fill(db, 'kept', 's-kept');
  const unknown = await postJson(server, '/project/delete', { projectSlug: 'nope' });
  assert.deepStrictEqual(await unknown.json(), { deleted: false });
  assert.strictEqual((await postJson(server, '/project/delete', {})).status, 400);
  const noToken = await fetch(`${baseUrl}/project/delete`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ projectSlug: 'kept' }),
  });
  assert.strictEqual(noToken.status, 403);
  assert.strictEqual(count(db, 'projects'), 1);
  server.close();
});
