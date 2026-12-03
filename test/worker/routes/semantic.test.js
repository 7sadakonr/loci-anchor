import test from 'node:test';
import assert from 'node:assert/strict';
import { testServer, getJson } from '../../helpers/test-server.js';
import { seed } from '../../helpers/seed.js';
import { createEmbedder } from '../../../src/worker/lib/embeddings.js';
import { register as search } from '../../../src/worker/routes/search.js';
import { register as ui } from '../../../src/worker/routes/ui.js';
import { register as stats } from '../../../src/worker/routes/stats.js';

const fakeFetch = async (url, init = {}) => ({
  ok: true,
  json: async () =>
    url.toString().endsWith('/api/tags')
      ? { models: [{ name: 'bge-m3:latest' }] }
      : { embeddings: JSON.parse(init.body).input.map((text) => (/cookie|ยืนยันตัวตน/.test(text) ? [1, 0] : [0, 1])) },
});

async function start(t, embedder = createEmbedder({ env: {}, fetch: fakeFetch })) {
  const app = testServer(search, ui, stats, embedder ? { embedder } : {});
  t.after(() => app.server.close());
  const wanted = seed(app.db, { text: 'session cookie replaces the old token', keywords: 'k' });
  seed(app.db, { text: 'colour of the header', keywords: 'k' });
  await embedder?.backfill(app.db);
  return { ...app, wanted };
}

const q = encodeURIComponent('ยืนยันตัวตน');

const VIEWER_KEYS = ['id', 'ts', 'file', 'kind', 'status', 'source', 'text', 'plan_ref',
  'superseded_by', 'superseded_reason', 'conflicts_with', 'importance', 'use_count', 'seen_count', 'state', 'score'];

test('search and the viewer find a memory by meaning when a local model is there', async (t) => {
  const { server, wanted } = await start(t);
  const found = await getJson(server, `/search?projectSlug=demo&q=${q}`);
  assert.deepStrictEqual(found.map((r) => r.id), [wanted]);
  assert.deepStrictEqual(Object.keys(found[0]), ['id', 'file', 'text', 'kind', 'status', 'ts']);
  const viewed = await getJson(server, `/api/observations?projectSlug=demo&q=${q}`);
  assert.deepStrictEqual(viewed.map((r) => r.id), [wanted]);
  assert.deepStrictEqual(Object.keys(viewed[0]), VIEWER_KEYS);
});

test('without one they search by words, in the same shape', async (t) => {
  const { server, wanted } = await start(t, null);
  assert.deepStrictEqual(await getJson(server, `/search?projectSlug=demo&q=${q}`), []);
  assert.deepStrictEqual((await getJson(server, '/search?projectSlug=demo&q=cookie')).map((r) => r.id), [wanted]);
  const viewed = await getJson(server, '/api/observations?projectSlug=demo&q=cookie');
  assert.deepStrictEqual(Object.keys(viewed[0]), VIEWER_KEYS);
  assert.ok(!('semantic' in (await getJson(server, '/stats?projectSlug=demo'))));
});

test('stats say how far the project has been embedded', async (t) => {
  const { server } = await start(t);
  assert.deepStrictEqual((await getJson(server, '/stats?projectSlug=demo')).semantic, { on: true, model: 'bge-m3', indexed: 2, total: 2 });
});
