import { VERSION } from '../../src/version.js';
import test from 'node:test';
import { once } from 'node:events';
import assert from 'node:assert/strict';
import { startServer } from '../../src/worker/server.js';

test('GET /health returns ok:true once the server is listening', async () => {
  const server = startServer(0, ':memory:'); // port 0 = ephemeral, read actual port from server.address()
  await once(server, 'listening');
  const res = await fetch(`http://127.0.0.1:${server.address().port}/health`);
  assert.strictEqual(res.status, 200);
  assert.deepStrictEqual(await res.json(), { ok: true, version: VERSION, pid: process.pid });
  server.close();
});
