import test from 'node:test';
import assert from 'node:assert/strict';
import { testServer, getJson } from '../../helpers/test-server.js';
import { seed, row } from '../../helpers/seed.js';
import { register as registerSearch } from '../../../src/worker/routes/search.js';

test('a full read by the model is counted; the person looking is not', async (t) => {
  const { server, db } = testServer(registerSearch);
  t.after(() => server.close());
  const mine = seed(db, { text: 'mine' });
  const theirs = seed(db, { slug: 'other', text: 'theirs' });
  const ids = `ids=${mine},${theirs}`;

  await getJson(server, `/observations?projectSlug=demo&${ids}`);
  assert.deepStrictEqual([row(db, mine).use_count, row(db, mine).last_used_at], [0, null]);

  await getJson(server, `/observations?projectSlug=demo&reader=mcp&${ids}`);
  await getJson(server, `/observations?projectSlug=demo&reader=mcp&ids=${mine},${mine}`);
  assert.strictEqual(row(db, mine).use_count, 2);
  assert.ok(Date.parse(row(db, mine).last_used_at));
  assert.strictEqual(row(db, theirs).use_count, 0);
});
