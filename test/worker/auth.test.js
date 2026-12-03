import { test } from 'node:test';
import assert from 'node:assert';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { testServer, TEST_TOKEN } from '../helpers/test-server.js';
import { openDatabase } from '../../src/worker/db.js';

function routes(app) {
  const echo = (ctx, res) => {
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ body: ctx.body }));
  };
  app.get('/echo', echo);
  app.post('/echo', echo);
}

function start(t, extra = {}) {
  const s = testServer(routes, extra);
  t.after(() => s.server.close());
  return s;
}

// fetch can't override Host or split a body, so talk to the socket for those.
function raw(baseUrl, { method = 'GET', path: p, headers = {}, chunks = [] }) {
  return new Promise((resolve, reject) => {
    const { port } = new URL(baseUrl);
    const req = http.request({ host: '127.0.0.1', port, path: p, method, headers }, (res) => {
      let body = '';
      res.setEncoding('utf8');
      res.on('data', (c) => (body += c));
      res.on('end', () => resolve({ status: res.statusCode, body }));
    });
    req.on('error', reject);
    const [first, ...rest] = chunks;
    if (first === undefined) return req.end();
    req.write(first);
    setTimeout(() => {
      for (const c of rest) req.write(c);
      req.end();
    }, 20);
  });
}

const withToken = { 'x-loci-token': TEST_TOKEN };
const post = (baseUrl, body, headers = withToken) =>
  fetch(`${baseUrl}/echo`, { method: 'POST', headers: { 'Content-Type': 'application/json', ...headers }, body });

test('every route needs the token, for reads and writes', async (t) => {
  const { baseUrl } = start(t);
  assert.strictEqual((await fetch(`${baseUrl}/echo`)).status, 403);
  assert.strictEqual((await fetch(`${baseUrl}/echo`, { headers: { 'x-loci-token': 'wrong' } })).status, 403);
  assert.strictEqual((await fetch(`${baseUrl}/echo`, { headers: { 'x-loci-token': 'test-tokeX' } })).status, 403);
  assert.strictEqual((await post(baseUrl, '{}', {})).status, 403);
  assert.strictEqual((await fetch(`${baseUrl}/echo`, { headers: withToken })).status, 200);
  assert.strictEqual((await post(baseUrl, '{}')).status, 200);
});

test('a worker without a token refuses everyone but /health', async (t) => {
  const { baseUrl } = start(t, { token: undefined });
  assert.strictEqual((await fetch(`${baseUrl}/echo`)).status, 403);
  assert.strictEqual((await fetch(`${baseUrl}/echo`, { headers: { 'x-loci-token': '' } })).status, 403);
  assert.strictEqual((await fetch(`${baseUrl}/health`)).status, 200);
});

test('a Host that is not loopback is refused on every route, even with the token', async (t) => {
  const { baseUrl } = start(t);
  for (const p of ['/echo', '/health']) {
    const r = await raw(baseUrl, { path: p, headers: { ...withToken, Host: 'evil.example.com:47475' } });
    assert.strictEqual(r.status, 403, p);
  }
});

test('a body over 1 MB gets 413', async (t) => {
  const { baseUrl } = start(t);
  assert.strictEqual((await post(baseUrl, JSON.stringify({ a: 'x'.repeat(1024 * 1024) }))).status, 413);
  assert.strictEqual((await post(baseUrl, JSON.stringify({ a: 'x'.repeat(900 * 1024) }))).status, 200);
});

test('broken or non-object JSON gets 400; an empty body is {}', async (t) => {
  const { baseUrl } = start(t);
  for (const bad of ['{"a":', '[1,2]', 'null', '"text"']) {
    assert.strictEqual((await post(baseUrl, bad)).status, 400, bad);
  }
  assert.deepStrictEqual(await (await post(baseUrl, '')).json(), { body: {} });
});

test('a Thai character split across two chunks survives', async (t) => {
  const { baseUrl } = start(t);
  const bytes = Buffer.from(JSON.stringify({ a: 'ความจำ' }));
  const cut = bytes.indexOf(Buffer.from('ค')) + 1;
  const r = await raw(baseUrl, {
    method: 'POST',
    path: '/echo',
    headers: { ...withToken, 'Content-Type': 'application/json' },
    chunks: [bytes.subarray(0, cut), bytes.subarray(cut)],
  });
  assert.strictEqual(JSON.parse(r.body).body.a, 'ความจำ');
});

test('the database and its backup are readable only by this user', { skip: process.platform === 'win32' }, (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'loci-perm-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const file = path.join(dir, 'memory.db');
  fs.writeFileSync(file, '', { mode: 0o644 });
  const db = openDatabase(file);
  db.exec("UPDATE meta SET value='3' WHERE key='schema_version'"); // old, so reopening backs it up
  db.close();
  fs.chmodSync(file, 0o644);
  openDatabase(file).close();
  assert.ok(fs.existsSync(`${file}.v3.bak`));
  for (const name of fs.readdirSync(dir)) {
    assert.strictEqual(fs.statSync(path.join(dir, name)).mode & 0o777, 0o600, name);
  }
});
