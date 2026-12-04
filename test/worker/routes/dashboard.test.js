import { test } from 'node:test';
import assert from 'node:assert';
import { register as registerUi } from '../../../src/worker/routes/ui.js';
import { register } from '../../../src/worker/routes/dashboard.js';
import { testServer, authHeaders } from '../../helpers/test-server.js';

const NOW = Date.parse('2026-12-10T12:00:00Z');

function seed(db) {
  db.prepare("INSERT INTO projects (id, slug, path) VALUES (1, 'demo', '/d'), (2, 'other', '/o')").run();
  const add = db.prepare(
    `INSERT INTO observations (id, project_id, session_id, ts, file, kind, status, text, keywords, superseded_by, superseded_reason, conflicts_with)
     VALUES (?,?,?,?,?,?,'open',?,'',?,?,?)`
  );
  add.run(1, 1, 's1', '2026-12-08T01:00:00Z', '/d/db.js', 'decision', 'use JSON files', 2, 'replaced', null);
  add.run(2, 1, 's2', '2026-12-09T01:00:00Z', '/d/db.js', 'decision', 'use SQLite', null, null, null);
  add.run(3, 1, 's2', '2026-12-09T02:00:00Z', null, 'instruction', 'answer in Thai', null, null, null);
  add.run(4, 1, 's2', '2026-12-09T20:00:00Z', null, 'instruction', 'answer in English', null, null, 3);
  add.run(5, 1, null, '2026-10-01T01:00:00Z', '/d/db.js', 'capture', 'long ago', null, null, null);
  add.run(6, 2, 's9', '2026-12-09T01:00:00Z', '/o/secret.js', 'capture', 'secret of other project', null, null, null);
  const session = db.prepare('INSERT INTO sessions (id, project_id, started_at, ended_at, summary) VALUES (?,?,?,?,?)');
  session.run('s1', 1, '2026-12-08T00:00:00Z', '2026-12-08T03:00:00Z', 'Requested: pick storage\nCompleted: picked');
  session.run('s2', 1, '2026-12-09T00:00:00Z', null, null);
}

function start() {
  const t = testServer(register, registerUi, { now: () => NOW });
  seed(t.db);
  return t;
}

const get = (baseUrl, path) => fetch(`${baseUrl}${path}`, { headers: authHeaders(baseUrl) });
const read = async (baseUrl, path) => (await get(baseUrl, path)).json();
const ROUTES = ['/api/overview', '/api/timeline', '/api/graph'];

test('the dashboard routes need the token and a project, and know nothing of an unknown one', async () => {
  const { server, baseUrl } = start();
  for (const route of ROUTES) {
    assert.strictEqual((await fetch(`${baseUrl}${route}?projectSlug=demo`)).status, 403, route);
    assert.strictEqual((await get(baseUrl, route)).status, 400, route);
    const unknown = await get(baseUrl, `${route}?projectSlug=nope`);
    assert.strictEqual(unknown.status, 200, route);
    assert.ok(!(await unknown.text()).includes('secret'), route);
    assert.ok(!(await (await get(baseUrl, `${route}?projectSlug=demo`)).text()).includes('secret'), route);
  }
  server.close();
});

test('overview counts what is in use, set aside and waiting', async () => {
  const { server, baseUrl } = start();
  const o = await read(baseUrl, '/api/overview?projectSlug=demo');
  assert.deepStrictEqual([o.total, o.active, o.setAside.count], [5, 3, 1]);
  assert.deepStrictEqual(o.waiting, [{ id: 4, text: 'answer in English', otherId: 3, otherText: 'answer in Thai' }]);
  assert.deepStrictEqual(o.setAside.recent, [{ id: 1, by: 2, reason: 'replaced', text: 'use JSON files' }]);
  assert.ok(!('byKind' in o) && !('topFiles' in o));
  server.close();
});

test('overview activity covers 30 local days, quiet ones included', async () => {
  const { server, baseUrl } = start();
  const utc = (await read(baseUrl, '/api/overview?projectSlug=demo')).days;
  assert.strictEqual(utc.length, 30);
  assert.deepStrictEqual([utc[0].day, utc[29].day], ['2026-11-11', '2026-12-10']);
  assert.deepStrictEqual(utc.filter((d) => d.count).map((d) => [d.day, d.count]), [['2026-12-08', 1], ['2026-12-09', 3]]);
  // 20:00 UTC is already the next day seven hours east.
  const bangkok = (await read(baseUrl, '/api/overview?projectSlug=demo&tz=420')).days;
  assert.deepStrictEqual(bangkok.filter((d) => d.count).map((d) => [d.day, d.count]), [['2026-12-08', 1], ['2026-12-09', 2], ['2026-12-10', 1]]);
  for (const tz of ['900', 'abc', '1.5']) {
    assert.strictEqual((await get(baseUrl, `/api/overview?projectSlug=demo&tz=${tz}`)).status, 400, tz);
  }
  server.close();
});

test('timeline groups memories by session, newest first, with replacement chains', async () => {
  const { server, baseUrl } = start();
  const { sessions, more } = await read(baseUrl, '/api/timeline?projectSlug=demo');
  assert.strictEqual(more, false);
  assert.deepStrictEqual(sessions.map((s) => [s.id, s.memories.map((m) => m.id)]), [['s2', [2, 3, 4]], ['s1', [1]], [null, [5]]]);
  assert.deepStrictEqual([sessions[1].started_at, sessions[1].summary], ['2026-12-08T00:00:00Z', 'Requested: pick storage\nCompleted: picked']);
  assert.deepStrictEqual([sessions[2].started_at, sessions[2].summary], [null, null]);
  const replaced = sessions[1].memories[0];
  assert.strictEqual(replaced.state, 'replaced');
  assert.deepStrictEqual(replaced.chain.map((m) => [m.id, m.state, m.text]), [[1, 'replaced', 'use JSON files'], [2, 'active', 'use SQLite']]);
  assert.ok(!('chain' in sessions[2].memories[0]));
  server.close();
});

test('timeline shows as many sessions as asked and says when there are more', async () => {
  const { server, baseUrl } = start();
  const page = await read(baseUrl, '/api/timeline?projectSlug=demo&limit=1');
  assert.deepStrictEqual([page.sessions.map((s) => s.id), page.more], [['s2'], true]);
  server.close();
});

test('a round with a summary but no memories has its place in time, one with neither does not', async () => {
  const { server, db, baseUrl } = start();
  const session = db.prepare('INSERT INTO sessions (id, project_id, started_at, ended_at, summary) VALUES (?,?,?,?,?)');
  session.run('talk', 1, '2026-12-08T10:00:00Z', '2026-12-08T11:00:00Z', 'Completed: only talked');
  session.run('silent', 1, '2026-12-09T22:00:00Z', null, '  ');
  const all = await read(baseUrl, '/api/timeline?projectSlug=demo');
  assert.deepStrictEqual(all.sessions.map((s) => s.id), ['s2', 'talk', 's1', null]);
  assert.deepStrictEqual([all.sessions[1].memories, all.sessions[1].latest], [[], '2026-12-08T11:00:00Z']);
  const page = await read(baseUrl, '/api/timeline?projectSlug=demo&limit=2');
  assert.deepStrictEqual([page.sessions.map((s) => s.id), page.more], [['s2', 'talk'], true]);
  server.close();
});

test('graph returns placed nodes and the ties between them', async () => {
  const { server, baseUrl } = start();
  const g = await read(baseUrl, '/api/graph?projectSlug=demo');
  assert.deepStrictEqual([g.total, g.shown, g.truncated, g.width, g.height], [5, 5, false, 1000, 700]);
  assert.ok(g.nodes.every((n) => n.x >= 0 && n.x <= g.width && n.y >= 0 && n.y <= g.height));
  assert.ok(g.nodes.some((n) => n.id === 'f:/d/db.js'));
  assert.ok(g.edges.some((e) => e.type === 'replaced' && e.source === 'm:1' && e.target === 'm:2'));
  assert.ok(g.edges.some((e) => e.type === 'conflict' && e.source === 'm:4' && e.target === 'm:3'));
  const empty = await read(baseUrl, '/api/graph?projectSlug=nope');
  assert.deepStrictEqual([empty.nodes, empty.edges, empty.total], [[], [], 0]);
  server.close();
});

test('the memory list says where each memory stands and what a waiting one is up against', async () => {
  const { server, baseUrl } = start();
  const rows = await read(baseUrl, '/api/observations?projectSlug=demo');
  const byId = new Map(rows.map((r) => [r.id, r]));
  assert.deepStrictEqual(rows.map((r) => r.state), ['waiting', 'active', 'active', 'replaced', 'active']);
  assert.deepStrictEqual([byId.get(4).conflicts_with, byId.get(4).otherText], [3, 'answer in Thai']);
  assert.deepStrictEqual([byId.get(1).superseded_by, byId.get(1).superseded_reason], [2, 'replaced']);
  assert.ok(rows.every((r) => typeof r.score === 'number' && !('keywords' in r) && 'seen_count' in r && 'use_count' in r && 'importance' in r));
  assert.ok(!('otherText' in byId.get(3)));
  // A waiting memory keeps its other side even when a filter hides that one.
  const found = await read(baseUrl, '/api/observations?projectSlug=demo&q=English');
  assert.strictEqual(found[0].otherText, 'answer in Thai');
  assert.ok(!('keywords' in found[0]));
  server.close();
});

const pulse = (baseUrl, query = 'projectSlug=demo') => read(baseUrl, `/api/pulse?${query}`);

test('the pulse needs the token, and names the session asked for', async () => {
  const asked = [];
  const t = testServer(register, { now: () => NOW, readTitle: (id) => (asked.push(id), id ? 'My session' : null) });
  seed(t.db);
  assert.strictEqual((await fetch(`${t.baseUrl}/api/pulse`)).status, 403);
  assert.strictEqual((await pulse(t.baseUrl, 'projectSlug=demo&session=abc')).title, 'My session');
  const bare = await pulse(t.baseUrl, '');
  assert.strictEqual(bare.title, null);
  assert.ok(bare.stamp);
  assert.deepStrictEqual(asked, ['abc', null]);
  t.server.close();
});

test('the pulse counts the habits waiting to be decided', async () => {
  const { server, baseUrl, db } = start();
  assert.strictEqual((await pulse(baseUrl)).habitsWaiting, 0);
  const add = db.prepare("INSERT INTO preferences (text, status) VALUES (?, ?)");
  add.run('one', 'pending');
  add.run('two', 'approved');
  add.run('three', 'rejected');
  assert.strictEqual((await pulse(baseUrl)).habitsWaiting, 1);
  server.close();
});

test('the pulse names the newest habit waiting, so a new one is told apart from a count', async () => {
  const { server, baseUrl, db } = start();
  assert.strictEqual((await pulse(baseUrl)).newestHabit, 0);
  const add = db.prepare('INSERT INTO preferences (id, text, status) VALUES (?, ?, ?)');
  add.run(3, 'one', 'candidate');
  add.run(7, 'two', 'candidate');
  add.run(9, 'three', 'approved');
  assert.strictEqual((await pulse(baseUrl)).newestHabit, 7);
  server.close();
});

test('a suggestion made after the newest one was deleted still counts as newer', async () => {
  const { server, baseUrl, db } = start();
  const add = db.prepare("INSERT INTO preferences (text, status, first_seen) VALUES (?, 'candidate', ?)");
  add.run('one', '2026-12-01T10:00:00.000Z');
  const before = (await pulse(baseUrl)).newestHabit;
  db.exec('DELETE FROM preferences');
  add.run('two', '2026-12-02T10:00:00.000Z'); // SQLite gives it the same id
  assert.ok((await pulse(baseUrl)).newestHabit > before);
  server.close();
});

test('the pulse stamp moves only when something the page shows changes', async () => {
  const { server, baseUrl, db } = start();
  let last = (await pulse(baseUrl)).stamp;
  const step = async (sql, moves) => {
    db.exec(sql);
    const { stamp } = await pulse(baseUrl);
    assert.strictEqual(stamp !== last, moves, sql);
    last = stamp;
  };
  await step('SELECT 1', false);
  await step("UPDATE observations SET use_count = 5, last_used_at = 'now' WHERE id = 2", false);
  await step("INSERT INTO raw_events (project_id, tool_name, payload) VALUES (1, 'Edit', 'x')", false);
  await step("UPDATE observations SET text = 'secret changed' WHERE id = 6", false);
  await step("UPDATE observations SET text = 'use Sqlite' WHERE id = 2", true);
  await step("UPDATE observations SET conflicts_with = NULL WHERE id = 4", true);
  await step("INSERT INTO observations (project_id, ts, text) VALUES (1, '2026-12-10T00:00:00Z', 'new')", true);
  await step('DELETE FROM observations WHERE id = 5', true);
  await step("UPDATE sessions SET summary = 'Completed: more' WHERE id = 's2'", true);
  await step("INSERT INTO preferences (text, status) VALUES ('be brief', 'candidate')", true);
  await step("UPDATE preferences SET status = 'approved'", true);
  server.close();
});
