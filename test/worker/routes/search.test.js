import test from 'node:test';
import assert from 'node:assert/strict';
import { testServer, getJson, authHeaders } from '../../helpers/test-server.js';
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
  const res = await getJson(server, `/timeline?projectSlug=demo&id=${ids[2]}`);
  const texts = res.map((o) => o.text);
  assert.deepStrictEqual(texts, ['one', 'two', 'three', 'four', 'five']);
  server.close();
});

test('GET /observations?ids=1,2 returns exactly those full rows', async () => {
  const { server, db } = testServer(registerSearch);
  const { ids } = seedObservations(db, 'demo', [{ text: 'a' }, { text: 'b' }, { text: 'c' }]);
  const res = await getJson(server, `/observations?projectSlug=demo&ids=${ids[0]},${ids[2]}`);
  assert.strictEqual(res.length, 2);
  assert.deepStrictEqual(res.map((o) => o.text).sort(), ['a', 'c']);
  server.close();
});

test('GET /search finds Thai keywords, returns at most 10 matches with status and date', async () => {
  const { server, db } = testServer(registerSearch);
  const { ids } = seedObservations(db, 'demo', Array.from({ length: 14 }, (_, i) => ({ text: `note ${i}` })));
  db.prepare("UPDATE observations SET keywords='ติดตั้ง install'").run();

  const res = await getJson(server, `/search?projectSlug=demo&q=${encodeURIComponent('วิธีติดตั้ง')}`);
  assert.strictEqual(res.length, 10);
  assert.strictEqual(res[0].id, ids[13]);
  assert.deepStrictEqual(Object.keys(res[0]).sort(), ['file', 'id', 'kind', 'status', 'text', 'ts']);
  server.close();
});

test('GET /observations?projectSlug= leaves out other projects', async () => {
  const { server, db } = testServer(registerSearch);
  const mine = seedObservations(db, 'mine', [{ text: 'a' }]);
  const theirs = seedObservations(db, 'theirs', [{ text: 'b' }]);
  const res = await getJson(server, `/observations?ids=${mine.ids[0]},${theirs.ids[0]}&projectSlug=mine`);
  assert.deepStrictEqual(res.map((o) => o.text), ['a']);
  server.close();
});

test('reading by id without projectSlug is refused', async () => {
  const { server, db } = testServer(registerSearch);
  const { ids } = seedObservations(db, 'demo', [{ text: 'secret' }]);
  for (const path of [`/observations?ids=${ids[0]}`, `/timeline?id=${ids[0]}`, '/search?q=secret']) {
    const res = await fetch(`http://127.0.0.1:${server.address().port}${path}`, { headers: authHeaders(server) });
    assert.strictEqual(res.status, 400, path);
    assert.doesNotMatch(await res.text(), /"text"/);
  }
  server.close();
});

test('GET /timeline gives nothing for an id of another project, or an unknown project', async () => {
  const { server, db } = testServer(registerSearch);
  seedObservations(db, 'mine', [{ text: 'a' }]);
  const theirs = seedObservations(db, 'theirs', [{ text: 'b' }, { text: 'c' }]);
  for (const slug of ['mine', 'nope']) {
    assert.deepStrictEqual(await getJson(server, `/timeline?projectSlug=${slug}&id=${theirs.ids[0]}`), []);
    assert.deepStrictEqual(await getJson(server, `/observations?projectSlug=${slug}&ids=${theirs.ids[0]}`), []);
  }
  server.close();
});
