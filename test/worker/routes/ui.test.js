import { test } from 'node:test';
import assert from 'node:assert';
import http from 'node:http';
import { register } from '../../../src/worker/routes/ui.js';
import { testServer, authHeaders, postJson } from '../../helpers/test-server.js';

function seed(db) {
  db.prepare("INSERT INTO projects (id, slug, path) VALUES (1, 'demo', '/d'), (2, 'other', '/o')").run();
  const add = db.prepare('INSERT INTO observations (project_id, ts, kind, status, text, keywords) VALUES (?,?,?,?,?,?)');
  add.run(1, '2026-12-01T01:00:00Z', 'decision', 'open', 'เลือกใช้ SQLite เก็บความจำ', 'sqlite ความจำ');
  add.run(1, '2026-12-02T01:00:00Z', 'instruction', 'open', 'always answer in Thai', 'thai');
  add.run(1, '2026-12-03T01:00:00Z', 'capture', 'open', '<script>alert(1)</script>', '');
  add.run(2, '2026-12-03T01:00:00Z', 'capture', 'open', 'secret of other project', '');
  db.prepare("INSERT INTO sessions (id, project_id, started_at, summary) VALUES ('s1', 1, '2026-12-01T00:00:00Z', 'did things')").run();
}

const start = (extra) => {
  const t = testServer(register, { token: 'tok', ...extra });
  seed(t.db);
  return t;
};

// A GET carrying the server's token, as the signed-in page sends it.
const get = (baseUrl, path) => fetch(`${baseUrl}${path}`, { headers: authHeaders(baseUrl) });

// fetch can't override Host, so talk to the socket directly for that.
function rawGet(baseUrl, path, host) {
  return new Promise((resolve, reject) => {
    const { port } = new URL(baseUrl);
    http.get({ host: '127.0.0.1', port, path, headers: { Host: host } }, (res) => {
      let body = '';
      res.on('data', (c) => (body += c));
      res.on('end', () => resolve({ status: res.statusCode, body }));
    }).on('error', reject);
  });
}

test('lists projects with counts', async () => {
  const { server, baseUrl } = start();
  const rows = await (await get(baseUrl, `/api/projects`)).json();
  assert.deepStrictEqual(rows.map((r) => [r.slug, r.observations]).sort(), [['demo', 3], ['other', 1]]);
  server.close();
});

test('projects say where they are and which repository they are', async () => {
  const { server, db, baseUrl } = start();
  db.prepare("UPDATE projects SET git_remote='https://github.com/me/demo.git' WHERE id=1").run();
  const rows = await (await get(baseUrl, `/api/projects`)).json();
  const demo = rows.find((r) => r.slug === 'demo');
  assert.deepStrictEqual([demo.path, demo.gitRemote], ['/d', 'https://github.com/me/demo.git']);
  server.close();
});

test('observations: newest first, filtered by kind, never another project', async () => {
  const { server, baseUrl } = start();
  const all = await (await get(baseUrl, `/api/observations?projectSlug=demo`)).json();
  assert.strictEqual(all.length, 3);
  assert.strictEqual(all[0].kind, 'capture');
  assert.ok(!all.some((r) => r.text.includes('secret')));
  const instr = await (await get(baseUrl, `/api/observations?projectSlug=demo&kind=instruction`)).json();
  assert.deepStrictEqual(instr.map((r) => r.text), ['always answer in Thai']);
  server.close();
});

test('observations: Thai search', async () => {
  const { server, baseUrl } = start();
  const q = encodeURIComponent('ความจำ');
  const rows = await (await get(baseUrl, `/api/observations?projectSlug=demo&q=${q}`)).json();
  assert.ok(rows.some((r) => r.text.includes('SQLite')));
  server.close();
});

test('sessions and unknown project', async () => {
  const { server, baseUrl } = start();
  const s = await (await get(baseUrl, `/api/sessions?projectSlug=demo`)).json();
  assert.strictEqual(s[0].summary, 'did things');
  assert.deepStrictEqual(await (await get(baseUrl, `/api/observations?projectSlug=nope`)).json(), []);
  server.close();
});

test('a foreign Host (DNS rebinding) gets 403 and no token', async () => {
  const { server, baseUrl } = start();
  for (const path of ['/', '/api/projects', '/api/observations?projectSlug=demo']) {
    const r = await rawGet(baseUrl, path, 'evil.example.com:47475');
    assert.strictEqual(r.status, 403);
    assert.ok(!r.body.includes('tok'));
  }
  server.close();
});

test('the page and its files load without a token and never contain it, with a strict CSP', async () => {
  const { server, baseUrl } = start({ token: 'secret-value' });
  const res = await fetch(`${baseUrl}/`);
  assert.strictEqual(res.status, 200);
  const html = await res.text();
  assert.ok(!html.includes('secret-value') && !html.includes('__LOCI_TOKEN__'));
  assert.match(res.headers.get('content-security-policy'), /default-src 'self'/);
  assert.strictEqual((await fetch(`${baseUrl}/ui/app.js`)).status, 200);
  assert.strictEqual((await fetch(`${baseUrl}/ui/style.css`)).status, 200);
  assert.strictEqual((await fetch(`${baseUrl}/api/projects`)).status, 403);
  server.close();
});

const exchange = (baseUrl, ticket) =>
  fetch(`${baseUrl}/ui/session`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ ticket }) });

test('a ticket needs the token to issue, and buys the token exactly once', async (t) => {
  const { server, baseUrl } = start();
  t.after(() => server.close());
  const anonymous = await fetch(`${baseUrl}/ui/ticket`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' });
  assert.strictEqual(anonymous.status, 403);
  const { ticket } = await (await postJson(baseUrl, '/ui/ticket', {})).json();
  assert.match(ticket, /^[0-9a-f]{48}$/);
  assert.deepStrictEqual(await (await exchange(baseUrl, ticket)).json(), { token: 'tok' });
  for (const spent of [ticket, 'nope', '', undefined]) {
    const res = await exchange(baseUrl, spent);
    assert.strictEqual(res.status, 403);
    assert.ok(!(await res.text()).includes('tok"'));
  }
});

test('a ticket expires after 60 seconds', async (t) => {
  let clock = 1000;
  const { server, baseUrl } = start({ now: () => clock });
  t.after(() => server.close());
  const issue = async () => (await (await postJson(baseUrl, '/ui/ticket', {})).json()).ticket;
  const early = await issue();
  const late = await issue();
  clock += 59_000;
  assert.strictEqual((await exchange(baseUrl, early)).status, 200);
  clock += 2_000;
  assert.strictEqual((await exchange(baseUrl, late)).status, 403);
});

test('the page script writes memory text with textContent, not innerHTML', async () => {
  const { server, baseUrl } = start();
  const js = await (await fetch(`${baseUrl}/ui/app.js`)).text();
  assert.ok(!/innerHTML|insertAdjacentHTML|document\.write/.test(js.replace(/\/\/.*$/gm, '')));
  server.close();
});

// /prefs is token-guarded even for GET, so the page must send the token on reads too.
test('viewer sends the token on GET requests as well as POST', async () => {
  const { server, baseUrl } = start();
  try {
    const js = await (await fetch(`${baseUrl}/ui/app.js`)).text();
    assert.ok(!js.includes('body === undefined ? {} :'), 'GET must not go out without the token header');
  } finally {
    server.close();
  }
});
