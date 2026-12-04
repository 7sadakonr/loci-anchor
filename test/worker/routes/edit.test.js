import test from 'node:test';
import assert from 'node:assert/strict';
import { testServer, postJson } from '../../helpers/test-server.js';
import { register as registerEdit } from '../../../src/worker/routes/edit.js';

async function edit(body) {
  const backgroundTasks = [];
  const { server, db } = testServer(registerEdit, {
    runClaude: async () => JSON.stringify({ items: [{ id: 1, keywords: ['new-kw'] }] }),
    backgroundTasks,
  });
  db.prepare("INSERT INTO projects (slug) VALUES ('demo')").run();
  db.prepare("INSERT INTO observations (project_id, text, keywords) VALUES (1, 'before', 'old-kw')").run();
  const json = await (await postJson(server, '/observations/edit', body)).json();
  const immediately = db.prepare('SELECT text, keywords FROM observations').get();
  await Promise.all(backgroundTasks);
  const later = db.prepare('SELECT text, keywords FROM observations').get();
  server.close();
  return { json, immediately, later };
}

test('POST /observations/edit changes the text, returns the old one, then refreshes keywords', async () => {
  const { json, later } = await edit({ id: 1, projectSlug: 'demo', text: 'after' });
  assert.deepStrictEqual(json, { updated: true, previous: 'before' });
  assert.deepStrictEqual({ ...later }, { text: 'after', keywords: 'new-kw' });
});

for (const [label, body] of [
  ['an unknown id', { id: 9, projectSlug: 'demo', text: 'after' }],
  ['another project', { id: 1, projectSlug: 'other', text: 'after' }],
  ['empty text', { id: 1, projectSlug: 'demo', text: '  ' }],
]) {
  test(`POST /observations/edit changes nothing for ${label}`, async () => {
    const { json, later } = await edit(body);
    assert.deepStrictEqual(json, { updated: false });
    assert.deepStrictEqual({ ...later }, { text: 'before', keywords: 'old-kw' });
  });
}

test('POST /observations/edit drops the title that described the old text', async (t) => {
  const backgroundTasks = [];
  const { server, db } = testServer(registerEdit, { runClaude: async () => '{"items":[]}', backgroundTasks });
  t.after(() => server.close());
  db.prepare("INSERT INTO projects (slug) VALUES ('demo')").run();
  db.prepare("INSERT INTO observations (project_id, text, title) VALUES (1, 'before', 'old title')").run();
  await postJson(server, '/observations/edit', { id: 1, projectSlug: 'demo', text: 'after' });
  await Promise.all(backgroundTasks);
  assert.strictEqual(db.prepare('SELECT title FROM observations').get().title, null);
});
