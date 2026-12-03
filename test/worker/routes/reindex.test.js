import test from 'node:test';
import assert from 'node:assert/strict';
import { testServer, postJson } from '../../helpers/test-server.js';
import { register as registerReindex } from '../../../src/worker/routes/reindex.js';

async function reindex({ rows, runClaude, body = {} }) {
  const backgroundTasks = [];
  const { server, db } = testServer(registerReindex, { runClaude, logFailure: () => {}, backgroundTasks });
  db.exec("INSERT INTO projects (slug) VALUES ('demo'), ('other')");
  const insert = db.prepare('INSERT INTO observations (project_id, text, keywords) VALUES (1, ?, ?)');
  for (const [text, keywords] of rows) insert.run(text, keywords);
  const res = await postJson(server, '/reindex', body);
  const json = await res.json();
  await Promise.all(backgroundTasks);
  server.close();
  const keywords = db.prepare('SELECT keywords FROM observations ORDER BY id').all().map((r) => r.keywords);
  return { status: res.status, json, keywords };
}

/** Replies with keywords "kw<id>" for every id listed in the prompt. */
function fakeClaude(prompts = []) {
  return async (prompt) => {
    prompts.push(prompt);
    const items = [...prompt.matchAll(/^(\d+)\t/gm)].map((m) => ({ id: Number(m[1]), keywords: [`kw${m[1]}`] }));
    return JSON.stringify({ items });
  };
}

test('POST /reindex fills only missing keywords, 20 memories per call', async () => {
  const prompts = [];
  const rows = Array.from({ length: 25 }, (_, i) => [`memory ${i}`, i === 0 ? 'already' : null]);
  const { status, json, keywords } = await reindex({ rows, runClaude: fakeClaude(prompts) });
  assert.strictEqual(status, 202);
  assert.deepStrictEqual(json, { pending: 24 });
  assert.strictEqual(prompts.length, 2);
  assert.strictEqual(keywords[0], 'already');
  assert.strictEqual(keywords[24], 'kw25');
});

test('POST /reindex with ids refreshes those memories even if they have keywords', async () => {
  const { keywords } = await reindex({ rows: [['a', 'old'], ['b', 'old']], runClaude: fakeClaude(), body: { ids: [2], projectSlug: 'demo' } });
  assert.deepStrictEqual(keywords, ['old', 'kw2']);
});

test('POST /reindex ignores ids it did not ask about and keeps old keywords on bad replies', async () => {
  const outsider = async () => JSON.stringify({ items: [{ id: 1, keywords: ['hijack'] }, { id: 2, keywords: [] }] });
  const first = await reindex({ rows: [['a', 'old'], ['b', 'old']], runClaude: outsider, body: { ids: [2], projectSlug: 'demo' } });
  assert.deepStrictEqual(first.keywords, ['old', 'old']);
  const second = await reindex({ rows: [['a', null]], runClaude: async () => 'nonsense' });
  assert.deepStrictEqual(second.keywords, [null]);
});

test('asking to reindex twice at once pays for each memory only once', async () => {
  const prompts = [];
  const backgroundTasks = [];
  const answer = fakeClaude(prompts);
  // Slow enough that the second request arrives while the first is still waiting.
  const slowClaude = async (prompt) => {
    await new Promise((resolve) => setTimeout(resolve, 200));
    return answer(prompt);
  };
  const { server, db } = testServer(registerReindex, { runClaude: slowClaude, backgroundTasks });
  db.exec("INSERT INTO observations (project_id, text) VALUES (1, 'a')");
  await Promise.all([postJson(server, '/reindex', {}), postJson(server, '/reindex', {})]);
  await Promise.all(backgroundTasks);
  server.close();
  assert.strictEqual(prompts.length, 1);
});

test('POST /reindex with ids only touches memories of that project and requires projectSlug', async () => {
  const other = await reindex({ rows: [['a', 'old']], runClaude: fakeClaude(), body: { ids: [1], projectSlug: 'other' } });
  assert.deepStrictEqual(other.json, { pending: 0 });
  assert.deepStrictEqual(other.keywords, ['old']);
  const missing = await reindex({ rows: [['a', 'old']], runClaude: fakeClaude(), body: { ids: [1] } });
  assert.strictEqual(missing.status, 400);
  assert.deepStrictEqual(missing.keywords, ['old']);
});
