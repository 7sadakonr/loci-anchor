import test from 'node:test';
import assert from 'node:assert/strict';
import { testServer, getJson } from '../../helpers/test-server.js';
import { register as registerSearch } from '../../../src/worker/routes/search.js';

function seedProject(db, slug) {
  db.prepare('INSERT INTO projects (slug, path, git_remote) VALUES (?, NULL, NULL)').run(slug);
  return db.prepare('SELECT * FROM projects WHERE slug=?').get(slug).id;
}

function seedObservations(db, slug, entries) {
  const projectId = seedProject(db, slug);
  const insert = db.prepare(
    'INSERT INTO observations (project_id, session_id, ts, file, kind, status, source, text, plan_ref) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)'
  );
  const ids = [];
  entries.forEach((e, i) => {
    insert.run(
      projectId,
      's1',
      new Date(2026, 10, 28, 9, 0, i).toISOString(),
      e.file ?? 'f.ts',
      'capture',
      'open',
      'direct',
      e.text,
      null
    );
    ids.push(db.prepare('SELECT last_insert_rowid() AS id').get().id);
  });
  return { projectId, ids };
}

test('GET /search ranks a payload containing the query term above one that does not', async () => {
  const { server, db } = testServer(registerSearch);
  seedObservations(db, 'demo', [
    { text: 'unrelated formatting fix' },
    { text: 'switched auth to cookies' },
  ]);
  const res = await getJson(server, '/search?projectSlug=demo&q=auth');
  assert.ok(res.length >= 1);
  assert.ok(res[0].text.includes('auth'));
  server.close();
});

test('GET /timeline returns neighbors ordered by time around the matched id', async () => {
  const { server, db } = testServer(registerSearch);
  const { ids } = seedObservations(db, 'demo', [
    { text: 'one' }, { text: 'two' }, { text: 'three' }, { text: 'four' }, { text: 'five' },
  ]);
  const res = await getJson(server, `/timeline?id=${ids[2]}`);
  const texts = res.map((o) => o.text);
  assert.deepStrictEqual(texts, ['one', 'two', 'three', 'four', 'five']);
  server.close();
});

test('GET /observations?ids=1,2 returns exactly those full rows', async () => {
  const { server, db } = testServer(registerSearch);
  const { ids } = seedObservations(db, 'demo', [{ text: 'a' }, { text: 'b' }, { text: 'c' }]);
  const res = await getJson(server, `/observations?ids=${ids[0]},${ids[2]}`);
  assert.strictEqual(res.length, 2);
  assert.deepStrictEqual(res.map((o) => o.text).sort(), ['a', 'c']);
  server.close();
});
