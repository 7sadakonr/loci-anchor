import test from 'node:test';
import assert from 'node:assert/strict';
import { testServer, getJson, postJson } from '../../helpers/test-server.js';
import { register as registerReview } from '../../../src/worker/routes/review.js';
import { register as registerForget } from '../../../src/worker/routes/forget.js';
import { register as registerStats } from '../../../src/worker/routes/stats.js';
import { register as registerContext } from '../../../src/worker/routes/context.js';
import { seed, row } from '../../helpers/seed.js';

function start(t) {
  const app = testServer(registerReview, registerForget, registerStats, registerContext);
  t.after(() => app.server.close());
  return app;
}
const post = async (server, path, body) => (await postJson(server, path, { projectSlug: 'demo', ...body })).json();

const instruction = (db, text, extra = {}) => seed(db, { text, kind: 'instruction', provenance: 'user', ...extra });
function conflict(db) {
  const old = instruction(db, 'answer in Thai');
  const next = instruction(db, 'answer in English', { conflicts_with: old });
  return { old, next };
}
const inUse = async (server) => (await getJson(server, '/context?projectSlug=demo')).instructions.map((o) => o.id).sort();

test('restore puts a set-aside memory back in use', async (t) => {
  const { server, db } = start(t);
  const newer = seed(db, { text: 'cookies auth' });
  const old = seed(db, { text: 'token auth', superseded_by: newer, superseded_reason: 'replaced' });

  assert.deepStrictEqual(await post(server, '/restore', { id: old }), { restored: true, text: 'token auth' });
  assert.strictEqual(row(db, old).superseded_by, null);
  assert.strictEqual(row(db, old).superseded_reason, null);
});

test('restore says why it did nothing', async (t) => {
  const { server, db } = start(t);
  const { next } = conflict(db);
  const plain = seed(db, { text: 'in use' });
  const foreign = seed(db, { slug: 'other', text: 'theirs', superseded_by: 1, superseded_reason: 'replaced' });

  assert.deepStrictEqual(await post(server, '/restore', { id: plain }), { restored: false, problem: 'in-use' });
  assert.deepStrictEqual(await post(server, '/restore', { id: next }), { restored: false, problem: 'waiting' });
  assert.deepStrictEqual(await post(server, '/restore', { id: foreign }), { restored: false, problem: 'not-found' });
  assert.strictEqual(row(db, foreign).superseded_by, 1);
});

test('resolve new replaces the older instruction', async (t) => {
  const { server, db } = start(t);
  const { old, next } = conflict(db);
  const other = instruction(db, 'answer in Japanese', { conflicts_with: old });

  const result = await post(server, '/resolve', { id: next, choice: 'new' });
  assert.deepStrictEqual(result, { resolved: true, text: 'answer in English', otherId: old, otherText: 'answer in Thai' });
  assert.strictEqual(row(db, old).superseded_by, next);
  assert.strictEqual(row(db, old).superseded_reason, 'replaced');
  assert.strictEqual(row(db, next).conflicts_with, null);
  // Anything else waiting on the older one now waits on what replaced it.
  assert.strictEqual(row(db, other).conflicts_with, next);
  assert.deepStrictEqual(await inUse(server), [next]);
});

test('resolve old turns the new instruction down for good, restorable', async (t) => {
  const { server, db } = start(t);
  const { old, next } = conflict(db);

  assert.strictEqual((await post(server, '/resolve', { id: next, choice: 'old' })).resolved, true);
  assert.strictEqual(row(db, next).superseded_reason, 'rejected');
  assert.deepStrictEqual(await inUse(server), [old]);
  // It is turned down, not still waiting.
  assert.strictEqual((await getJson(server, '/context?projectSlug=demo')).waiting, 0);
  assert.deepStrictEqual((await getJson(server, '/stats?projectSlug=demo')).waiting, []);
  assert.deepStrictEqual(await post(server, '/resolve', { id: next, choice: 'new' }), { resolved: false, problem: 'not-waiting' });
  // Forgetting the one that was kept must not bring the turned-down one back.
  await post(server, '/forget', { id: old });
  assert.deepStrictEqual(await inUse(server), []);
  await post(server, '/restore', { id: next });
  assert.deepStrictEqual(await inUse(server), [next]);
});

test('restoring a replaced instruction puts the choice back to the developer', async (t) => {
  const { server, db } = start(t);
  const { old, next } = conflict(db);
  await post(server, '/resolve', { id: next, choice: 'new' });

  assert.deepStrictEqual(await post(server, '/restore', { id: old }), { restored: true, text: 'answer in Thai', reopened: next });
  // Two instructions that disagree never both apply without a say-so.
  assert.deepStrictEqual(await inUse(server), [old]);
  assert.strictEqual(row(db, next).conflicts_with, old);
});

test('restoring a replaced instruction reopens whichever replaced it last', async (t) => {
  const { server, db } = start(t);
  const { old, next } = conflict(db);
  await post(server, '/resolve', { id: next, choice: 'new' });
  const latest = instruction(db, 'answer in Japanese', { conflicts_with: next });
  await post(server, '/resolve', { id: latest, choice: 'new' });

  assert.strictEqual((await post(server, '/restore', { id: old })).reopened, latest);
  assert.deepStrictEqual(await inUse(server), [old]);
});

test('restoring a turned-down instruction makes it wait again', async (t) => {
  const { server, db } = start(t);
  const { old, next } = conflict(db);
  await post(server, '/resolve', { id: next, choice: 'old' });

  assert.deepStrictEqual(await post(server, '/restore', { id: next }), { restored: true, text: 'answer in English', waitingOn: old });
  assert.deepStrictEqual(await inUse(server), [old]);
  assert.strictEqual((await getJson(server, '/context?projectSlug=demo')).waiting, 1);
});

test('forgetting a turned-down instruction leaves no pointer to its id', async (t) => {
  const { server, db } = start(t);
  const { next } = conflict(db);
  await post(server, '/resolve', { id: next, choice: 'old' });
  const behind = instruction(db, 'older still', { superseded_by: next, superseded_reason: 'replaced' });

  await post(server, '/forget', { id: next });
  assert.strictEqual(row(db, behind).superseded_by, null);
});

test('resolve both keeps the two instructions', async (t) => {
  const { server, db } = start(t);
  const { old, next } = conflict(db);

  await post(server, '/resolve', { id: next, choice: 'both' });
  assert.deepStrictEqual(await inUse(server), [old, next]);
});

test('resolve acts only on a waiting instruction of this project', async (t) => {
  const { server, db } = start(t);
  const { old, next } = conflict(db);

  assert.deepStrictEqual(await post(server, '/resolve', { id: old, choice: 'new' }), { resolved: false, problem: 'not-waiting' });
  assert.deepStrictEqual(await post(server, '/resolve', { id: next, choice: 'new', projectSlug: 'other' }), { resolved: false, problem: 'not-found' });
  assert.strictEqual((await postJson(server, '/resolve', { projectSlug: 'demo', id: next, choice: 'maybe' })).status, 400);
  assert.strictEqual(row(db, next).conflicts_with, old);
});

test('restore, resolve and dedupe need a project', async (t) => {
  const { server } = start(t);
  for (const path of ['/restore', '/resolve', '/dedupe']) {
    assert.strictEqual((await postJson(server, path, { id: 1, choice: 'new' })).status, 400, path);
  }
});

const long = 'The worker reads its port from LOCI_PORT and falls back to the default when it is unset';

test('dedupe sets older copies aside, keeping the newest, in this project only', async (t) => {
  const { server, db } = start(t);
  const oldest = seed(db, { text: long, file: 'src/port.js' });
  const middle = seed(db, { text: long.toUpperCase(), file: 'src/port.js' });
  const newest = seed(db, { text: `${long}.`, file: 'src/port.js', seen_count: 1 });
  const elsewhere = seed(db, { text: long, file: 'src/other.js' });
  const foreign = [seed(db, { slug: 'other', text: long }), seed(db, { slug: 'other', text: long })];

  const { pairs } = await post(server, '/dedupe');
  assert.deepStrictEqual(pairs.map((p) => [p.id, p.kept]).sort(), [[oldest, newest], [middle, newest]]);
  assert.strictEqual(row(db, oldest).superseded_reason, 'duplicate');
  assert.strictEqual(row(db, newest).superseded_by, null);
  // Restoring must be a full undo, so the kept row is left as it was.
  assert.strictEqual(row(db, newest).seen_count, 1);
  for (const id of [elsewhere, ...foreign]) assert.strictEqual(row(db, id).superseded_by, null);
  assert.deepStrictEqual((await post(server, '/dedupe')).pairs, []);
});

test('dedupe merges instructions only when worded the same, and moves what waited on them', async (t) => {
  const { server, db } = start(t);
  const first = instruction(db, `${long} on Linux`);
  const again = instruction(db, `${long} on Linux`);
  const nearly = instruction(db, `${long} on Linus`);
  const waiting = instruction(db, `${long} on Linux`, { conflicts_with: first });

  const { pairs } = await post(server, '/dedupe');
  assert.deepStrictEqual(pairs.map((p) => [p.id, p.kept]), [[first, again]]);
  assert.strictEqual(row(db, nearly).superseded_by, null);
  assert.strictEqual(row(db, waiting).superseded_by, null);
  assert.strictEqual(row(db, waiting).conflicts_with, again);
});

test('status of a project lists what waits and what was set aside', async (t) => {
  const { server, db } = start(t);
  const { old, next } = conflict(db);
  const gone = seed(db, { text: 'token auth', superseded_by: old, superseded_reason: 'replaced' });
  seed(db, { slug: 'other', text: 'theirs', superseded_by: 1, superseded_reason: 'duplicate' });

  const stats = await getJson(server, '/stats?projectSlug=demo');
  assert.deepStrictEqual(stats.waiting, [{ id: next, text: 'answer in English', otherId: old, otherText: 'answer in Thai' }]);
  assert.deepStrictEqual(stats.setAside, { count: 1, recent: [{ id: gone, by: old, reason: 'replaced', text: 'token auth' }] });

  const overall = await getJson(server, '/stats');
  assert.strictEqual(overall.workerUp, true);
  assert.strictEqual(overall.waiting, undefined);
  const context = await getJson(server, '/context?projectSlug=demo');
  assert.strictEqual(context.waiting, 1);
});
