import test from 'node:test';
import { once } from 'node:events';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { startServer } from '../../src/worker/server.js';

const tempPidFile = () => path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'loci-pid-')), 'worker.pid');

test('startServer writes its own pid file once it is listening', async () => {
  const pidFile = tempPidFile();
  const server = startServer(0, ':memory:', null, { pidFile });
  await once(server, 'listening');
  assert.strictEqual(fs.readFileSync(pidFile, 'utf8'), String(process.pid));
  server.close();
});

test('startServer leaves the pid file alone when the port is already taken', async () => {
  const first = startServer(0, ':memory:');
  await once(first, 'listening');
  const pidFile = tempPidFile();
  const second = startServer(first.address().port, ':memory:', null, { pidFile });
  await once(second, 'error');
  assert.strictEqual(fs.existsSync(pidFile), false);
  first.close();
});
