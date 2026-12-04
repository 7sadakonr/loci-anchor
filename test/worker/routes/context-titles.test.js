import test from 'node:test';
import assert from 'node:assert/strict';
import { testServer, getJson } from '../../helpers/test-server.js';
import { seed, row } from '../../helpers/seed.js';
import { register as registerContext } from '../../../src/worker/routes/context.js';

function setup(t, runClaude) {
  const backgroundTasks = [];
  const prompts = [];
  const { server, db } = testServer(registerContext, {
    backgroundTasks,
    logFailure: () => {},
    runClaude: async (prompt) => { prompts.push(prompt); return runClaude(prompt); },
  });
  t.after(() => server.close());
  const get = async (query) => {
    const reply = await getJson(server, `/context?projectSlug=demo${query}`);
    await Promise.all(backgroundTasks);
    return reply;
  };
  return { db, get, prompts };
}

const titleEvery = (prompt) =>
  JSON.stringify({ items: [...prompt.matchAll(/^(\d+)\t/gm)].map((m) => ({ id: Number(m[1]), title: `title ${m[1]}` })) });

test('/context?fillTitles=1 titles only the memories the banner lists, once', async (t) => {
  const { db, get, prompts } = setup(t, titleEvery);
  const ids = Array.from({ length: 8 }, (_, i) => seed(db, { text: `open note ${i}` }));

  await get('&fillTitles=1');
  assert.strictEqual(prompts.length, 1);
  assert.deepStrictEqual(ids.map((id) => row(db, id).title), [null, null, null, ...ids.slice(3).map((id) => `title ${id}`)]);

  await get('&fillTitles=1');
  assert.strictEqual(prompts.length, 1);
});

test('/context without fillTitles never calls claude', async (t) => {
  const { db, get, prompts } = setup(t, titleEvery);
  seed(db, { text: 'a note' });
  await get('');
  assert.strictEqual(prompts.length, 0);
});

test('a title made for text that has since changed is not stored', async (t) => {
  let db;
  const context = setup(t, (prompt) => {
    db.prepare("UPDATE observations SET text='edited meanwhile'").run();
    return titleEvery(prompt);
  });
  db = context.db;
  const id = seed(db, { text: 'a note' });
  await context.get('&fillTitles=1');
  assert.strictEqual(row(db, id).title, null);
});

test('a claude that cannot run leaves the memory untitled for a later session', async (t) => {
  const { db, get, prompts } = setup(t, () => { throw new Error('offline'); });
  const id = seed(db, { text: 'a note' });
  await get('&fillTitles=1');
  await get('&fillTitles=1');
  assert.strictEqual(prompts.length, 2);
  assert.strictEqual(row(db, id).title, null);
});
