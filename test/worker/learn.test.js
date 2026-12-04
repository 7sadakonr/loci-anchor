import test from 'node:test';
import assert from 'node:assert/strict';
import { openDatabase } from '../../src/worker/db.js';
import { learnFromSignals, setLearning, recordSignal, listPreferences } from '../../src/worker/learn.js';

const HOUR = 3_600_000;

function setup({ on = true } = {}) {
  const db = openDatabase(':memory:');
  setLearning(db, on);
  return db;
}

function session(db, id, prompts = ['one', 'two', 'three'], { ageMs = 0 } = {}) {
  const now = Date.now() - ageMs;
  for (const text of prompts) recordSignal(db, { sessionId: id, kind: 'prompt', text, permissionMode: 'plan' }, now);
}

const reply = (body) => async () => JSON.stringify(body);
const signals = (db) => db.prepare('SELECT COUNT(*) AS c FROM signals').get().c;
const learn = (db, sessionId, runClaude) => learnFromSignals(db, { sessionId, runClaude, logFailure: () => {} });

test('nothing is stored while learning is off, and turning it off deletes what was', () => {
  const off = setup({ on: false });
  session(off, 's1');
  assert.strictEqual(signals(off), 0);

  const db = setup();
  session(db, 's1');
  setLearning(db, false);
  assert.strictEqual(signals(db), 0);
});

test('a habit becomes a candidate, gains a second session, and the signals are deleted', async () => {
  const db = setup();
  session(db, 's1');
  recordSignal(db, { sessionId: 's1', kind: 'model_switch', model: 'claude-sonnet', text: 'opus → sonnet' });
  let prompt = '';
  await learn(db, 's1', async (p) => {
    prompt = p;
    return JSON.stringify({ matches: [], new: [{ text: 'Plans before implementing' }] });
  });

  assert.match(prompt, /mode=plan[^\n]*one/);
  assert.match(prompt, /opus → sonnet/);
  assert.strictEqual(signals(db), 0);
  assert.deepStrictEqual(
    listPreferences(db).map((p) => [p.text, p.status, p.sessions]),
    [['Plans before implementing', 'candidate', 1]]
  );

  session(db, 's2');
  await learn(db, 's2', async (p) => {
    assert.match(p, /p1 \[candidate\] Plans before implementing/);
    return JSON.stringify({ matches: [1], new: [] });
  });
  assert.strictEqual(listPreferences(db)[0].sessions, 2);
});

test('rejected habits are shown to the model but never revived or duplicated', async () => {
  const db = setup();
  db.prepare("INSERT INTO preferences (text, status, first_seen, last_seen) VALUES ('Never rejected twice', 'rejected', '', '')").run();
  session(db, 's1');
  await learn(db, 's1', reply({ matches: [1], new: [{ text: '  never REJECTED twice ' }] }));
  assert.deepStrictEqual(listPreferences(db).map((p) => [p.status, p.sessions]), [['rejected', 0]]);
});

test('model output is validated: at most 3 new habits, one line, 200 characters, secrets removed', async () => {
  const db = setup();
  session(db, 's1');
  await learn(db, 's1', reply({
    matches: ['x', 99],
    new: [{ text: 7 }, { text: `line\nbreak ${'z '.repeat(200)}` }, { text: 'token=abc123' }, { text: 'b' }, { text: 'c' }],
  }));
  const texts = listPreferences(db).map((p) => p.text);
  assert.strictEqual(texts.length, 3);
  assert.ok(texts.every((t) => t.length <= 200 && !t.includes('\n') && !t.includes('abc123')));
});

for (const [label, runClaude] of [
  ['claude fails', async () => { throw new Error('offline'); }],
  ['the reply is unusable', async () => 'no json'],
]) {
  test(`signals are kept for a later run when ${label}`, async () => {
    const db = setup();
    session(db, 's1');
    await learn(db, 's1', runClaude);
    assert.strictEqual(signals(db), 3);
    assert.strictEqual(listPreferences(db).length, 0);
  });
}

test('a closed session with fewer than 3 prompts is discarded without calling claude', async () => {
  const db = setup();
  session(db, 's1', ['just one']);
  let calls = 0;
  await learn(db, 's1', async () => { calls++; return '{}'; });
  assert.strictEqual(calls, 0);
  assert.strictEqual(signals(db), 0);
});

test('other sessions are left alone while active, picked up once idle, and expire after 7 days', async () => {
  const db = setup();
  session(db, 'closing');
  session(db, 'active');
  session(db, 'idle', ['a', 'b', 'c'], { ageMs: 7 * HOUR });
  session(db, 'ancient', ['a', 'b', 'c'], { ageMs: 8 * 24 * HOUR });
  let calls = 0;
  await learn(db, 'closing', async () => { calls++; return '{"matches":[],"new":[]}'; });
  assert.strictEqual(calls, 2);
  assert.deepStrictEqual(
    db.prepare('SELECT DISTINCT session_id AS s FROM signals').all().map((r) => r.s),
    ['active']
  );
});

test('a session with a standing instruction is learned from even with one prompt, and its habit is marked explicit', async () => {
  const db = setup();
  recordSignal(db, { sessionId: 's1', kind: 'prompt', text: 'ต่อไปนี้เขียน PR เป็นภาษาไทย', explicit: true, permissionMode: 'plan' });
  let prompt = '';
  await learn(db, 's1', async (p) => { prompt = p; return JSON.stringify({ matches: [], new: [{ text: 'Write PRs in Thai', explicit: true }] }); });
  assert.ok(prompt.includes('standing-instruction'));
  const [habit] = listPreferences(db);
  assert.strictEqual(habit.explicit, 1);
  assert.strictEqual(habit.sessions, 1);
});

test('the model cannot mark a habit explicit when the session had no standing instruction', async () => {
  const db = setup();
  session(db, 's1');
  await learn(db, 's1', reply({ matches: [], new: [{ text: 'Plans first', explicit: true }] }));
  assert.strictEqual(listPreferences(db)[0].explicit, 0);
});

test('claude is asked only for habits of directing and answering, never for matters of one project', async () => {
  const db = setup();
  session(db, 's1');
  let prompt = '';
  await learn(db, 's1', async (p) => { prompt = p; return '{"matches":[],"new":[]}'; });
  assert.match(prompt, /how the developer directs Claude/);
  assert.match(prompt, /how Claude should reply and report/);
  assert.match(prompt, /Never record anything about the thing being built[^\n]*design[^\n]*even when[^\n]*always or never/);
  assert.match(prompt, /unrelated project/);
  assert.match(prompt, /standing-instruction[^\n]*only when/);
});
