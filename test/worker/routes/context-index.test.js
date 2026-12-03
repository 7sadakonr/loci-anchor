import test from 'node:test';
import assert from 'node:assert/strict';
import { testServer, getJson } from '../../helpers/test-server.js';
import { seed } from '../../helpers/seed.js';
import { register as registerContext } from '../../../src/worker/routes/context.js';

test('/context offers an index chosen by score from every memory in use, beside the newest ones', async (t) => {
  const { server, db } = testServer(registerContext);
  t.after(() => server.close());
  const now = Date.now();
  const at = (minutesAgo) => new Date(now - minutesAgo * 60_000).toISOString();

  const important = seed(db, { kind: 'decision', importance: 3, ts: at(60 * 24 * 60), text: 'we keep zero dependencies' });
  const replaced = seed(db, { kind: 'decision', importance: 3, superseded_by: important, ts: at(5), text: 'old choice' });
  for (let i = 0; i < 60; i++) seed(db, { ts: at(100 - i), text: `routine ${i}` });

  const { observations, index } = await getJson(server, '/context?projectSlug=demo');
  assert.strictEqual(observations.length, 50);
  assert.ok(!observations.some((o) => o.id === important));
  assert.strictEqual(index.length, 20);
  assert.strictEqual(index[0].id, important);
  assert.ok(!index.some((o) => o.id === replaced));
});
