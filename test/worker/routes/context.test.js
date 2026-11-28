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
