import test from 'node:test';
import assert from 'node:assert/strict';
import { testServer, getJson } from '../../helpers/test-server.js';
import { register as registerContext } from '../../../src/worker/routes/context.js';

function seedProject(db, slug) {
  db.prepare('INSERT INTO projects (slug, path, git_remote) VALUES (?, NULL, NULL)').run(slug);
  return db.prepare('SELECT * FROM projects WHERE slug=?').get(slug).id;
}

function seedObservations(db, slug, count) {
  const projectId = seedProject(db, slug);
  const insert = db.prepare(
    'INSERT INTO observations (project_id, session_id, ts, file, kind, status, source, text, plan_ref) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)'
  );
  for (let i = 0; i < count; i++) {
    const ts = new Date(2026, 10, 28, 9, 0, i).toISOString();
    insert.run(projectId, 's1', ts, 'f.ts', 'capture', 'open', 'direct', `obs ${i}`, null);
  }
}

test('GET /context returns the 50 most recent observations for the project, newest first', async () => {
  const { server, db } = testServer(registerContext);
  seedObservations(db, 'demo', 60);
  const res = await getJson(server, '/context?projectSlug=demo');
  assert.strictEqual(res.observations.length, 50);
  assert.ok(res.observations[0].ts > res.observations[1].ts);
  server.close();
});

// The spec's SessionStart injection reads "recent entries... + session
// summaries" — the worker already writes a summary to sessions.summary on
// every Stop (src/worker/routes/summarize.js), but nothing downstream ever
// reads it back. /context must surface it too, or summarization is dead
// weight: computed, stored, and never seen by anyone.
test('GET /context also returns recent session summaries for the project, newest first, skipping sessions with no summary yet', async () => {
  const { server, db } = testServer(registerContext);
  const projectId = seedProject(db, 'demo');
  const insertSession = db.prepare(
    'INSERT INTO sessions (id, project_id, started_at, ended_at, summary) VALUES (?, ?, ?, ?, ?)'
  );
  insertSession.run('s1', projectId, '2026-11-28T09:00:00.000Z', '2026-11-28T09:30:00.000Z', 'First session: set up auth.');
  insertSession.run('s2', projectId, '2026-11-28T10:00:00.000Z', '2026-11-28T10:30:00.000Z', 'Second session: fixed the CSRF bug.');
  insertSession.run('s3', projectId, '2026-11-28T11:00:00.000Z', null, null); // still open, never summarized

  try {
    const res = await getJson(server, '/context?projectSlug=demo');

    assert.strictEqual(res.recentSessions.length, 2);
    assert.strictEqual(res.recentSessions[0].summary, 'Second session: fixed the CSRF bug.');
    assert.strictEqual(res.recentSessions[1].summary, 'First session: set up auth.');
  } finally {
    server.close();
  }
});

test('GET /context returns approved and ready preferences even for an unknown project', async () => {
  const { server, db } = testServer(registerContext);
  const add = db.prepare("INSERT INTO preferences (text, status, first_seen, last_seen) VALUES (?, ?, '', '')");
  for (let i = 1; i <= 12; i++) add.run(`approved ${i}`, 'approved');
  add.run('ready', 'candidate'); // id 13
  add.run('seen once', 'candidate'); // id 14
  add.run('no', 'rejected');
  db.exec("INSERT INTO preference_evidence VALUES (13, 'a'), (13, 'b'), (14, 'a')");

  const { preferences } = await getJson(server, '/context?projectSlug=nothing');
  assert.strictEqual(preferences.approved.length, 10);
  assert.deepStrictEqual(preferences.pending.map((p) => p.text), ['ready']);
  server.close();
});

test('GET /context lists standing instructions apart from the newest 50, however old they are', async () => {
  const { server, db } = testServer(registerContext);
  seedObservations(db, 'demo', 60);
  const projectId = db.prepare("SELECT id FROM projects WHERE slug='demo'").get().id;
  db.prepare(
    'INSERT INTO observations (project_id, session_id, ts, file, kind, status, source, text, plan_ref) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)'
  ).run(projectId, 's0', new Date(2026, 0, 1).toISOString(), null, 'instruction', 'open', 'direct', 'Write PRs in Thai', null);
  const res = await getJson(server, '/context?projectSlug=demo');
  assert.deepStrictEqual(res.instructions.map((o) => o.text), ['Write PRs in Thai']);
  assert.strictEqual(res.observations.length, 50);
  assert.ok(res.observations.every((o) => o.kind !== 'instruction'));
  server.close();
});
