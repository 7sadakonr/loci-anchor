import test from 'node:test';
import assert from 'node:assert/strict';
import { testServer, getJson, postJson } from '../../helpers/test-server.js';
import { register as registerContext } from '../../../src/worker/routes/context.js';
import { register as registerSearch } from '../../../src/worker/routes/search.js';
import { register as registerForget } from '../../../src/worker/routes/forget.js';
import { seed, row } from '../../helpers/seed.js';

const start = () => testServer(registerContext, registerSearch, registerForget);

test('a superseded memory leaves context, search and timeline but stays readable by id', async (t) => {
  const { server, db } = start();
  t.after(() => server.close());
  const current = seed(db, { text: 'cookies auth', kind: 'decision' });
  const old = seed(db, { text: 'token auth', kind: 'decision', superseded_by: current, superseded_reason: 'replaced' });

  const context = await getJson(server, '/context?projectSlug=demo');
  assert.deepStrictEqual(context.observations.map((o) => o.id), [current]);
  const found = await getJson(server, '/search?projectSlug=demo&q=auth');
  assert.deepStrictEqual(found.map((o) => o.id), [current]);
  const timeline = await getJson(server, `/timeline?projectSlug=demo&id=${current}`);
  assert.deepStrictEqual(timeline.map((o) => o.id), [current]);

  const [full] = await getJson(server, `/observations?projectSlug=demo&ids=${old}`);
  assert.strictEqual(full.superseded_by, current);
  assert.strictEqual(full.superseded_reason, 'replaced');
  const around = await getJson(server, `/timeline?projectSlug=demo&id=${old}`);
  assert.deepStrictEqual(around.map((o) => o.id).sort(), [current, old].sort());
});

test('an instruction waiting on a conflict is not given to Claude, while the older one stays', async (t) => {
  const { server, db } = start();
  t.after(() => server.close());
  const kept = seed(db, { text: 'answer in Thai', kind: 'instruction', provenance: 'user' });
  seed(db, { text: 'answer in English', kind: 'instruction', provenance: 'user', conflicts_with: kept });

  const context = await getJson(server, '/context?projectSlug=demo');
  assert.deepStrictEqual(context.instructions.map((o) => o.id), [kept]);
  const found = await getJson(server, '/search?projectSlug=demo&q=answer');
  assert.deepStrictEqual(found.map((o) => o.id), [kept]);
});

test('forgetting the memory that replaced another brings the other one back', async (t) => {
  const { server, db } = start();
  t.after(() => server.close());
  const newer = seed(db, { text: 'cookies auth' });
  const old = seed(db, { text: 'token auth', superseded_by: newer, superseded_reason: 'replaced' });

  await postJson(server, '/forget', { id: newer, projectSlug: 'demo' });
  assert.strictEqual(row(db, old).superseded_by, null);
  assert.strictEqual(row(db, old).superseded_reason, null);
});

test('forgetting the middle of a replacement chain hands its older memory to the newest', async (t) => {
  const { server, db } = start();
  t.after(() => server.close());
  const newest = seed(db, { text: 'c' });
  const middle = seed(db, { text: 'b', superseded_by: newest, superseded_reason: 'replaced' });
  const oldest = seed(db, { text: 'a', superseded_by: middle, superseded_reason: 'duplicate' });

  await postJson(server, '/forget', { id: middle, projectSlug: 'demo' });
  assert.strictEqual(row(db, oldest).superseded_by, newest);
  assert.strictEqual(row(db, oldest).superseded_reason, 'duplicate');
});

test('forgetting an instruction releases the newer one that was waiting on it', async (t) => {
  const { server, db } = start();
  t.after(() => server.close());
  const old = seed(db, { text: 'answer in Thai', kind: 'instruction' });
  const waiting = seed(db, { text: 'answer in English', kind: 'instruction', conflicts_with: old });

  await postJson(server, '/forget', { id: old, projectSlug: 'demo' });
  assert.strictEqual(row(db, waiting).conflicts_with, null);
});
