import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { postWithTimeout } from '../../../src/hooks/lib/post-with-timeout.js';

test('postWithTimeout resolves normally against a server that answers promptly', async () => {
  const server = http.createServer((req, res) => {
    res.writeHead(202, { 'Content-Type': 'application/json' });
    res.end('{"accepted":true}');
  });
  await new Promise((resolve) => server.listen(0, resolve));
  const port = server.address().port;

  const res = await postWithTimeout(`http://127.0.0.1:${port}/x`, { a: 1 }, 2000);
  assert.strictEqual(res.status, 202);
  server.close();
});

test('postWithTimeout rejects (does not hang indefinitely) against a server that never responds', async () => {
  const server = http.createServer(() => {
    // never calls res.end() — simulates a hung worker
  });
  await new Promise((resolve) => server.listen(0, resolve));
  const port = server.address().port;

  const start = Date.now();
  await assert.rejects(() => postWithTimeout(`http://127.0.0.1:${port}/x`, {}, 150));
  assert.ok(Date.now() - start < 1000, 'should abort well before a real hang would');
  server.close();
});
