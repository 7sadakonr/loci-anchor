import { test } from 'node:test';
import assert from 'node:assert';
import http from 'node:http';
import { register } from '../../../src/worker/routes/ui.js';
import { testServer } from '../../helpers/test-server.js';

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
  const rows = await (await fetch(`${baseUrl}/api/projects`)).json();
  assert.deepStrictEqual(rows.map((r) => [r.slug, r.observations]).sort(), [['demo', 3], ['other', 1]]);
  server.close();
});

test('observations: newest first, filtered by kind, never another project', async () => {
  const { server, baseUrl } = start();
  const all = await (await fetch(`${baseUrl}/api/observations?projectSlug=demo`)).json();
  assert.strictEqual(all.length, 3);
  assert.strictEqual(all[0].kind, 'capture');
  assert.ok(!all.some((r) => r.text.includes('secret')));
  const instr = await (await fetch(`${baseUrl}/api/observations?projectSlug=demo&kind=instruction`)).json();
  assert.deepStrictEqual(instr.map((r) => r.text), ['always answer in Thai']);
  server.close();
});

test('observations: Thai search', async () => {
  const { server, baseUrl } = start();
  const q = encodeURIComponent('ความจำ');
  const rows = await (await fetch(`${baseUrl}/api/observations?projectSlug=demo&q=${q}`)).json();
  assert.ok(rows.some((r) => r.text.includes('SQLite')));
  server.close();
});

test('sessions and unknown project', async () => {
  const { server, baseUrl } = start();
  const s = await (await fetch(`${baseUrl}/api/sessions?projectSlug=demo`)).json();
  assert.strictEqual(s[0].summary, 'did things');
  assert.deepStrictEqual(await (await fetch(`${baseUrl}/api/observations?projectSlug=nope`)).json(), []);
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

test('the page embeds the token for a loopback Host, with a strict CSP', async () => {
  const { server, baseUrl } = start();
  const res = await fetch(`${baseUrl}/`);
  assert.strictEqual(res.status, 200);
  assert.match(await res.text(), /name="loci-token" content="tok"/);
  assert.match(res.headers.get('content-security-policy'), /default-src 'self'/);
  assert.strictEqual((await fetch(`${baseUrl}/ui/app.js`)).status, 200);
  assert.strictEqual((await fetch(`${baseUrl}/ui/style.css`)).status, 200);
  server.close();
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
