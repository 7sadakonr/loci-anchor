import test from 'node:test';
import assert from 'node:assert/strict';
import { testServer, postJson } from '../../helpers/test-server.js';
import { register as registerClose } from '../../../src/worker/routes/close.js';
import { setLearning, recordSignal } from '../../../src/worker/learn.js';

function seedSession(db, sessionId, slug) {
  db.prepare('INSERT INTO projects (slug, path, git_remote) VALUES (?, NULL, NULL)').run(slug);
  const projectId = db.prepare('SELECT * FROM projects WHERE slug=?').get(slug).id;
  db.prepare('INSERT INTO sessions (id, project_id, started_at, ended_at, summary) VALUES (?, ?, ?, NULL, NULL)').run(
    sessionId,
    projectId,
    new Date().toISOString()
  );
}

test('POST /session/close sets ended_at on the session row', async () => {
  const { server, db } = testServer(registerClose);
  seedSession(db, 's1', 'demo');

  const res = await postJson(server, '/session/close', { sessionId: 's1' });
  assert.strictEqual(res.status, 204);

  const row = db.prepare('SELECT ended_at FROM sessions WHERE id=?').get('s1');
  assert.ok(row.ended_at);
  server.close();
});

test('POST /session/close is a no-op for an unknown session id (no throw, no row created)', async () => {
  const { server, db } = testServer(registerClose);
  const res = await postJson(server, '/session/close', { sessionId: 'nope' });
  assert.strictEqual(res.status, 204);
  assert.strictEqual(db.prepare('SELECT COUNT(*) AS c FROM sessions').get().c, 0);
  server.close();
});

/** A server whose fake claude records each prompt's kind, with one open session. */
function closing(t, { summaryScheduler } = {}) {
  const calls = [];
  const backgroundTasks = [];
  const runClaude = async (prompt) => {
    if (prompt.startsWith('You are compressing')) {
      calls.push('compress');
      return '{"observations":[{"text":"compressed note"}]}';
    }
    if (prompt.startsWith('Summarize')) {
      calls.push('summary');
      return prompt.includes('compressed note') ? 'with the note' : 'plain';
    }
    calls.push('learn');
    return '{"matches":[],"new":[]}';
  };
  const { server, db } = testServer(registerClose, {
    runClaude, backgroundTasks, summaryScheduler, logFailure: () => {},
  });
  t.after(() => server.close());
  seedSession(db, 's1', 'demo');
  const projectId = db.prepare('SELECT id FROM projects').get().id;
  const close = async (sessionId = 's1') => {
    const res = await postJson(server, '/session/close', { sessionId });
    await Promise.all(backgroundTasks);
    return res;
  };
  const addObservation = () =>
    db.prepare("INSERT INTO observations (project_id, session_id, ts, text) VALUES (?, 's1', 'now', 'did X')").run(projectId);
  const addEvent = () =>
    db.prepare("INSERT INTO raw_events (project_id, session_id, ts, tool_name, payload) VALUES (?, 's1', 'now', 'Read', '{}')").run(projectId);
  const summary = () => db.prepare("SELECT summary FROM sessions WHERE id='s1'").get().summary;
  return { server, db, calls, close, addObservation, addEvent, summary };
}

test('POST /session/close cancels the waiting summary and writes it at once', async (ctx) => {
  const cancelled = [];
  const t = closing(ctx, { summaryScheduler: { cancel: (id) => cancelled.push(id) } });
  t.addObservation();

  const res = await t.close();

  assert.strictEqual(res.status, 204);
  assert.deepStrictEqual(cancelled, ['s1']);
  assert.deepStrictEqual(t.calls, ['summary']);
  assert.strictEqual(t.summary(), 'plain');
});

test('POST /session/close compresses pending events before summarizing', async (ctx) => {
  const t = closing(ctx);
  t.addEvent();

  await t.close();

  assert.deepStrictEqual(t.calls, ['compress', 'summary']);
  assert.strictEqual(t.summary(), 'with the note');
});

test('POST /session/close makes no model call for an unknown session', async (ctx) => {
  const t = closing(ctx);
  t.addEvent();

  const res = await t.close('nope');

  assert.strictEqual(res.status, 204);
  assert.deepStrictEqual(t.calls, []);
});

test('POST /session/close summarizes first, then learns', async (ctx) => {
  const t = closing(ctx);
  t.addObservation();
  setLearning(t.db, true);
  for (const text of ['one', 'two', 'three']) recordSignal(t.db, { sessionId: 's1', kind: 'prompt', text });

  await t.close();

  assert.deepStrictEqual(t.calls, ['summary', 'learn']);
});
