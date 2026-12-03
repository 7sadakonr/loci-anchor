import test from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { startServer } from '../../src/worker/server.js';

test('the real worker waits 5 quiet minutes before summarizing a session, however many turns it has', async (t) => {
  let scheduler;
  const server = startServer(0, ':memory:', (app) => {
    app.get('/probe', (ctx, res) => {
      scheduler = ctx.summaryScheduler;
      res.end('{}');
    });
  }, { token: 'tok' });
  t.after(() => server.close());
  await once(server, 'listening');

  await (await fetch(`http://127.0.0.1:${server.address().port}/probe`, { headers: { 'x-loci-token': 'tok' } })).text();

  assert.strictEqual(scheduler?.idleMs, 300_000);
  assert.strictEqual(scheduler.maxEvents, Infinity);
});
