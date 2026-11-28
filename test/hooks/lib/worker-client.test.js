import test from 'node:test';
import { once } from 'node:events';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { startServer } from '../../../src/worker/server.js';
import { ensureWorkerRunning } from '../../../src/hooks/lib/worker-client.js';

test('ensureWorkerRunning returns true when a server already answers /health', async () => {
  const server = startServer(0, ':memory:');
  await once(server, 'listening');
  const port = server.address().port;
  assert.strictEqual(await ensureWorkerRunning(port), true);
  server.close();
});

test('ensureWorkerRunning returns false (not true) if nothing is listening and spawn is stubbed to fail', async () => {
  const UNUSED_PORT = 58391; // nothing listens here in the test environment
  const pidFile = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'loci-pid-')), 'worker.pid');
  const result = await ensureWorkerRunning(UNUSED_PORT, {
    spawn: () => { throw new Error('boom'); },
    pidFile,
  });
  assert.strictEqual(result, false);
});
