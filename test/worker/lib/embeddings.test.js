import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { openDatabase } from '../../../src/worker/db.js';
import { createEmbedder } from '../../../src/worker/lib/embeddings.js';
import { seed } from '../../helpers/seed.js';

const reply = (body, ok = true) => Promise.resolve({ ok, status: ok ? 200 : 500, json: async () => body });

/** Stands in for Ollama: vectors count a few words, so tests can predict them. */
function fakeOllama({ models = ['bge-m3:latest'], onEmbed } = {}) {
  const calls = [];
  const fetch = (url, init = {}) => {
    const path = new URL(url).pathname;
    const body = init.body && JSON.parse(init.body);
    calls.push({ url: String(url), path, body, init });
    if (path === '/api/tags') return reply({ models: models.map((name) => ({ name, model: name })) });
    onEmbed?.(body);
    return reply({ model: body.model, embeddings: [body.input].flat().map(fakeVector) });
  };
  return { fetch, calls, embeds: () => calls.filter((c) => c.path === '/api/embed') };
}
const fakeVector = (text) => [/auth|login|ล็อกอิน/i.test(text) ? 3 : 0, /colour|สี/i.test(text) ? 4 : 0, 1];

const stored = (db) => db.prepare('SELECT * FROM embeddings ORDER BY observation_id').all();

test('only a model server on this machine is ever sent anything', async () => {
  for (const url of ['http://ollama.example.com:11434', 'http://10.0.0.5:11434', 'http://127.0.0.1.evil.test:11434', 'file:///tmp/x', 'nonsense']) {
    const ollama = fakeOllama();
    const embedder = createEmbedder({ env: { LOCI_OLLAMA_URL: url }, fetch: ollama.fetch });
    const db = openDatabase(':memory:');
    seed(db, { text: 'private' });
    assert.strictEqual(await embedder.embedQuery('private'), null, url);
    assert.strictEqual(await embedder.backfill(db), 0, url);
    assert.deepStrictEqual(ollama.calls, [], url);
    const status = await embedder.status(db, 1);
    assert.strictEqual(status.on, false, url);
    assert.match(status.reason, /LOCI_OLLAMA_URL/, url);
  }
});

test('it talks to the default address and follows no redirect', async () => {
  const ollama = fakeOllama();
  await createEmbedder({ env: {}, fetch: ollama.fetch }).embedQuery('hello');
  assert.deepStrictEqual(ollama.calls.map((c) => c.url), ['http://127.0.0.1:11434/api/tags', 'http://127.0.0.1:11434/api/embed']);
  assert.ok(ollama.calls.every((c) => c.init.redirect === 'error' && c.init.signal));
  assert.deepStrictEqual(ollama.embeds()[0].body, { model: 'bge-m3', input: ['hello'] });
});

test('a query comes back as a unit vector', async () => {
  const vector = await createEmbedder({ env: {}, fetch: fakeOllama().fetch }).embedQuery('login');
  assert.ok(vector instanceof Float32Array);
  assert.ok(Math.abs(Math.hypot(...vector) - 1) < 1e-6);
});

test('a model that is not installed is not asked for anything', async () => {
  const ollama = fakeOllama({ models: ['llama3.2:latest', 'bge-m3-custom:latest'] });
  const embedder = createEmbedder({ env: {}, fetch: ollama.fetch });
  const db = openDatabase(':memory:');
  seed(db, { text: 'x' });
  assert.strictEqual(await embedder.embedQuery('x'), null);
  assert.strictEqual(await embedder.backfill(db), 0);
  assert.deepStrictEqual(ollama.calls.map((c) => c.path), ['/api/tags']);
  const status = await embedder.status(db, 1);
  assert.deepStrictEqual([status.on, status.model], [false, 'bge-m3']);
  assert.match(status.reason, /not installed/);
});

test('the model can be chosen, with or without its tag', async () => {
  for (const model of ['nomic-embed-text', 'nomic-embed-text:v1.5']) {
    const ollama = fakeOllama({ models: ['nomic-embed-text:latest', 'nomic-embed-text:v1.5'] });
    assert.ok(await createEmbedder({ env: { LOCI_EMBED_MODEL: model }, fetch: ollama.fetch }).embedQuery('x'), model);
    assert.strictEqual(ollama.embeds()[0].body.model, model);
  }
});

test('without Ollama it gives up quietly and does not ask again for a while', async () => {
  let calls = 0;
  let time = 0;
  const embedder = createEmbedder({ env: {}, fetch: async () => { calls++; throw new Error('ECONNREFUSED'); }, now: () => time });
  assert.strictEqual(await embedder.embedQuery('x'), null);
  time = 30_000;
  assert.strictEqual(await embedder.embedQuery('x'), null);
  assert.strictEqual(calls, 1);
  time = 61_000;
  await embedder.embedQuery('x');
  assert.strictEqual(calls, 2);
  assert.match((await embedder.status(openDatabase(':memory:'), 1)).reason, /not found/);
});

test('a slow model does not hold a search up', async () => {
  const fetch = (url, { signal }) =>
    new Promise((resolve, reject) => {
      const hold = setTimeout(resolve, 5000);
      signal.addEventListener('abort', () => { clearTimeout(hold); reject(signal.reason); });
    });
  const started = Date.now();
  assert.strictEqual(await createEmbedder({ env: {}, fetch, queryTimeoutMs: 50 }).embedQuery('x'), null);
  assert.ok(Date.now() - started < 1000);
});

test('an answer that is not vectors is ignored', async () => {
  for (const embeddings of [undefined, [], [[]], [['a']], [[0, 0]], [[1], [1]]]) {
    const fetch = (url) => reply(url.toString().endsWith('/api/tags') ? { models: [{ name: 'bge-m3:latest' }] } : { embeddings });
    const embedder = createEmbedder({ env: {}, fetch });
    assert.strictEqual(await embedder.embedQuery('x'), null, JSON.stringify(embeddings));
  }
});

test('memories in use are embedded in batches, once', async () => {
  const db = openDatabase(':memory:');
  for (let i = 0; i < 20; i++) seed(db, { text: `login note ${i}`, file: 'a.js' });
  seed(db, { text: 'replaced', superseded_by: 1 });
  seed(db, { kind: 'instruction', text: 'waiting', conflicts_with: 1 });
  seed(db, { slug: 'other', text: 'long '.repeat(2000) });
  const ollama = fakeOllama();
  const embedder = createEmbedder({ env: {}, fetch: ollama.fetch });

  assert.strictEqual(await embedder.backfill(db), 21);
  assert.deepStrictEqual(ollama.embeds().map((c) => c.body.input.length), [16, 5]);
  const inputs = ollama.embeds().flatMap((c) => c.body.input);
  assert.ok(inputs.every((text) => text.length <= 4000));
  assert.ok(inputs.includes('a.js\nlogin note 0'));
  assert.ok(!inputs.some((text) => /replaced|waiting/.test(text)));
  assert.strictEqual(stored(db).length, 21);
  assert.strictEqual(stored(db)[0].model, 'bge-m3');
  assert.strictEqual(stored(db)[0].vector.byteLength, 12);

  assert.strictEqual(await embedder.backfill(db), 0);
  assert.strictEqual(ollama.embeds().length, 2);
  const projectId = db.prepare("SELECT id FROM projects WHERE slug='demo'").get().id;
  assert.deepStrictEqual(await embedder.status(db, projectId), { on: true, model: 'bge-m3', indexed: 20, total: 20 });

  db.prepare("UPDATE observations SET text='edited' WHERE id=1").run();
  assert.strictEqual((await embedder.status(db, projectId)).indexed, 19);
  assert.strictEqual(await embedder.backfill(db), 1);
});

test('changing the model embeds everything again', async () => {
  const db = openDatabase(':memory:');
  seed(db, { text: 'x' });
  await createEmbedder({ env: {}, fetch: fakeOllama().fetch }).backfill(db);
  const other = fakeOllama({ models: ['other:latest'] });
  assert.strictEqual(await createEmbedder({ env: { LOCI_EMBED_MODEL: 'other' }, fetch: other.fetch }).backfill(db), 1);
  assert.deepStrictEqual(stored(db).map((r) => r.model), ['other']);
});

test('a memory edited or removed while the model was busy gets no stale vector', async () => {
  const db = openDatabase(':memory:');
  const edited = seed(db, { text: 'before' });
  const removed = seed(db, { text: 'doomed' });
  let once = true;
  const ollama = fakeOllama({
    onEmbed: () => {
      if (!once) return;
      once = false;
      db.prepare("UPDATE observations SET text='after' WHERE id=?").run(edited);
      db.prepare('DELETE FROM observations WHERE id=?').run(removed);
    },
  });
  await createEmbedder({ env: {}, fetch: ollama.fetch }).backfill(db);
  assert.deepStrictEqual(ollama.embeds().map((c) => c.body.input), [['doomed', 'before'], ['after']]);
  assert.deepStrictEqual(stored(db).map((r) => r.observation_id), [edited]);
});

test('a failing batch stops the round instead of repeating', async () => {
  const db = openDatabase(':memory:');
  seed(db, { text: 'x' });
  let embeds = 0;
  const fetch = (url) => {
    if (url.toString().endsWith('/api/tags')) return reply({ models: [{ name: 'bge-m3:latest' }] });
    embeds++;
    return reply({ error: 'boom' }, false);
  };
  assert.strictEqual(await createEmbedder({ env: {}, fetch }).backfill(db), 0);
  assert.strictEqual(embeds, 1);
});

test('started, it fills in the background; stopped, it leaves the closed database alone', async () => {
  const db = openDatabase(':memory:');
  seed(db, { text: 'x' });
  const embedder = createEmbedder({ env: {}, fetch: fakeOllama().fetch });
  await embedder.start(db);
  assert.strictEqual(stored(db).length, 1);
  embedder.stop();
  db.close();
  assert.strictEqual(await embedder.backfill(db), 0);
});

test('over real HTTP against a stand-in server', async (t) => {
  const server = http.createServer(async (req, res) => {
    let raw = '';
    for await (const chunk of req) raw += chunk;
    res.writeHead(200, { 'Content-Type': 'application/json' });
    if (req.url === '/api/tags') return res.end(JSON.stringify({ models: [{ name: 'bge-m3:latest' }] }));
    res.end(JSON.stringify({ embeddings: JSON.parse(raw).input.map(fakeVector) }));
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  t.after(() => server.close());
  const embedder = createEmbedder({ env: { LOCI_OLLAMA_URL: `http://127.0.0.1:${server.address().port}` } });
  assert.strictEqual((await embedder.embedQuery('ล็อกอิน')).length, 3);
});
