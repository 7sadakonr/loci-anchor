import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { ensureWorkerRunning } from '../../../src/hooks/lib/worker-client.js';
import { DEFAULT_PORT } from '../../../src/port.js';

// Reproduces final-review finding I4: worker.pid can name a PID that is
// alive but isn't actually the worker (reused by an unrelated process, or
// a worker that's hung without ever binding its port). The old code took
// "PID is alive" as proof the worker itself was fine and never spawned a
// replacement, so memory capture stayed broken until a human manually
// deleted worker.pid. ensureWorkerRunning must respawn once health still
// fails for a "living" PID, not trust liveness over /health forever.
test('ensureWorkerRunning spawns a replacement when the pid file names a live but unresponsive process', async () => {
  const pidFile = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'loci-pid-')), 'worker.pid');
  // This test's own PID is guaranteed alive, but it is obviously not the
  // worker — it will never answer /health.
  fs.writeFileSync(pidFile, String(process.pid));

  let spawnCalls = 0;
  const result = await ensureWorkerRunning(DEFAULT_PORT, {
    pidFile,
    checkHealth: async () => false,
    sleep: async () => {},
    spawn: () => { spawnCalls++; return 999999; },
  });

  assert.strictEqual(spawnCalls, 1);
  // Only a worker that managed to bind its port may claim the pid file.
  assert.strictEqual(fs.readFileSync(pidFile, 'utf8').trim(), String(process.pid));
  assert.strictEqual(result, false); // health still never comes up in this test, and that's fine
});
