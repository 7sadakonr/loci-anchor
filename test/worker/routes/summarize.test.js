import test from 'node:test';
import assert from 'node:assert/strict';
import { testServer, postJson } from '../../helpers/test-server.js';
import { register as registerSummarize, summarizeSession } from '../../../src/worker/routes/summarize.js';
import { openDatabase } from '../../../src/worker/db.js';

function seedSession(db, sessionId, slug) {
  db.prepare('INSERT INTO projects (slug, path, git_remote) VALUES (?, NULL, NULL)').run(slug);
  const projectId = db.prepare('SELECT * FROM projects WHERE slug=?').get(slug).id;
  db.prepare('INSERT INTO sessions (id, project_id, started_at, ended_at, summary) VALUES (?, ?, ?, NULL, NULL)').run(
    sessionId,
    projectId,
    new Date().toISOString()
  );
  return projectId;
}

function seedObservation(db, projectId, sessionId, text) {
  db.prepare(
    "INSERT INTO observations (project_id, session_id, ts, file, kind, status, source, text, plan_ref) VALUES (?, ?, ?, NULL, 'capture', 'open', 'direct', ?, NULL)"
  ).run(projectId, sessionId, new Date().toISOString(), text);
}

test('POST /session/summarize responds immediately (202) without waiting on claude -p, then stores the summary in the background', async () => {
  const backgroundTasks = [];
  const { server, db } = testServer(registerSummarize, {
    runClaude: async () => {
      await new Promise((resolve) => setTimeout(resolve, 200));
      return 'Requested: X. Completed: Y. Next: Z.';
    },
    backgroundTasks,
  });
  seedObservation(db, seedSession(db, 's1', 'demo'), 's1', 'did X');

  const start = Date.now();
  const res = await postJson(server, '/session/summarize', { sessionId: 's1' });
  const elapsed = Date.now() - start;
  const body = await res.json();

  assert.strictEqual(res.status, 202);
  assert.deepStrictEqual(body, { accepted: true });
  // The response must not wait on the (200ms-simulated) claude -p call —
  // this is what the final review flagged as blocking every turn.
  assert.ok(elapsed < 100, `expected a fast response, took ${elapsed}ms`);

  // The row isn't updated yet...
  assert.strictEqual(db.prepare('SELECT summary FROM sessions WHERE id=?').get('s1').summary, null);

  // ...but it is once the background work this test can observe finishes.
  await Promise.all(backgroundTasks);
  assert.strictEqual(
    db.prepare('SELECT summary FROM sessions WHERE id=?').get('s1').summary,
    'Requested: X. Completed: Y. Next: Z.'
  );
  server.close();
});

test('POST /session/summarize 404s for an unknown session id', async () => {
  const { server, db } = testServer(registerSummarize, { runClaude: async () => 'x' });
  void db;
  const res = await postJson(server, '/session/summarize', { sessionId: 'nope' });
  assert.strictEqual(res.status, 404);
  server.close();
});

test('POST /session/summarize logs (and does not crash the worker) when the background claude -p call rejects', async () => {
  const backgroundTasks = [];
  let logged = false;
  const { server, db } = testServer(registerSummarize, {
    runClaude: async () => { throw new Error('boom'); },
    logFailure: () => { logged = true; },
    backgroundTasks,
  });
  seedObservation(db, seedSession(db, 's1', 'demo'), 's1', 'did X');

  const res = await postJson(server, '/session/summarize', { sessionId: 's1' });
  assert.strictEqual(res.status, 202);

  await Promise.all(backgroundTasks);
  assert.strictEqual(logged, true);
  server.close();
});

async function summarizeOnce(runClaude, seed) {
  const backgroundTasks = [];
  const { server, db } = testServer(registerSummarize, { runClaude, logFailure: () => {}, backgroundTasks });
  const projectId = seedSession(db, 's1', 'demo');
  db.prepare("UPDATE sessions SET summary='old summary' WHERE id='s1'").run();
  seed(db, projectId);
  await postJson(server, '/session/summarize', { sessionId: 's1' });
  await Promise.all(backgroundTasks);
  server.close();
  return db.prepare("SELECT summary FROM sessions WHERE id='s1'").get().summary;
}

test('POST /session/summarize summarizes only this session\'s observations', async () => {
  let seen = '';
  await summarizeOnce(
    async (prompt) => { seen = prompt; return 'new'; },
    (db, projectId) => {
      seedObservation(db, projectId, 's1', 'mine');
      seedObservation(db, projectId, 'other', 'someone-elses');
    }
  );
  assert.ok(seen.includes('mine'));
  assert.ok(!seen.includes('someone-elses'));
});

test('POST /session/summarize keeps the old summary when claude fails or returns nothing', async () => {
  const seed = (db, projectId) => seedObservation(db, projectId, 's1', 'mine');
  assert.strictEqual(await summarizeOnce(async () => { throw new Error('boom'); }, seed), 'old summary');
  assert.strictEqual(await summarizeOnce(async () => '  \n', seed), 'old summary');
});

test('POST /session/summarize does not call claude for a session with no observations', async () => {
  let calls = 0;
  const summary = await summarizeOnce(async () => { calls++; return 'new'; }, () => {});
  assert.strictEqual(calls, 0);
  assert.strictEqual(summary, 'old summary');
});

test('POST /session/summarize only restarts the quiet-period timer when the worker has one', async (t) => {
  const recorded = [];
  let calls = 0;
  const { server, db } = testServer(registerSummarize, {
    runClaude: async () => { calls++; return 'new'; },
    summaryScheduler: { recordEvent: (id) => recorded.push(id) },
  });
  t.after(() => server.close());
  seedObservation(db, seedSession(db, 's1', 'demo'), 's1', 'did X');

  for (let i = 0; i < 2; i++) {
    const res = await postJson(server, '/session/summarize', { sessionId: 's1' });
    assert.strictEqual(res.status, 202);
  }

  assert.deepStrictEqual(recorded, ['s1', 's1']);
  assert.strictEqual(calls, 0);
});

function seededDb() {
  const db = openDatabase(':memory:');
  seedObservation(db, seedSession(db, 's1', 'demo'), 's1', 'did X');
  return db;
}

const storedSummary = (db) => db.prepare("SELECT summary FROM sessions WHERE id='s1'").get().summary;

test('summarizeSession calls claude again only after the observations change', async () => {
  const db = seededDb();
  let calls = 0;
  const deps = { runClaude: async () => `summary ${++calls}`, logFailure: () => {} };

  await summarizeSession(db, 's1', deps);
  await summarizeSession(db, 's1', deps);
  assert.strictEqual(calls, 1);

  db.prepare("UPDATE observations SET text='did Y'").run();
  await summarizeSession(db, 's1', deps);
  assert.strictEqual(calls, 2);
  assert.strictEqual(storedSummary(db), 'summary 2');
});

test('summarizeSession pays once when two callers ask at the same time', async () => {
  const db = seededDb();
  let calls = 0;
  const deps = {
    runClaude: async () => {
      await new Promise((resolve) => setTimeout(resolve, 20));
      calls++;
      return 'new';
    },
    logFailure: () => {},
  };

  await Promise.all([summarizeSession(db, 's1', deps), summarizeSession(db, 's1', deps)]);
  assert.strictEqual(calls, 1);
});

test('summarizeSession tries again after a failed or empty reply', async () => {
  const db = seededDb();
  const replies = [async () => { throw new Error('boom'); }, async () => ' ', async () => 'at last'];
  let calls = 0;
  const deps = { runClaude: () => replies[calls++](), logFailure: () => {} };

  for (let i = 0; i < 3; i++) await summarizeSession(db, 's1', deps);

  assert.strictEqual(calls, 3);
  assert.strictEqual(storedSummary(db), 'at last');
});

test('summary prompt asks for the developer\'s own language', async () => {
  const db = openDatabase(':memory:');
  const projectId = seedSession(db, 's-lang', 'lang');
  seedObservation(db, projectId, 's-lang', 'did a thing');
  const prompts = [];
  await summarizeSession(db, 's-lang', { runClaude: async (p) => { prompts.push(p); return 'x'; }, logFailure: () => {} });
  assert.match(prompts[prompts.length - 1], /Write it in the language the developer mostly writes in/);
});

test('summary prompt stays bounded in a long session, keeping the newest observations', async () => {
  const db = openDatabase(':memory:');
  db.prepare("INSERT INTO sessions (id, project_id) VALUES ('long', 1)").run();
  const insert = db.prepare(
    "INSERT INTO observations (project_id, session_id, ts, kind, status, source, text) VALUES (1, 'long', ?, 'capture', 'open', 'direct', ?)"
  );
  for (let i = 0; i < 200; i++) {
    insert.run(`2026-11-28T09:00:00.${String(i).padStart(3, '0')}Z`, `note-${i} ${'x'.repeat(300)}`);
  }
  let prompt = '';
  await summarizeSession(db, 'long', { runClaude: async (p) => { prompt = p; return 'ok'; } });
  assert.ok(prompt.length < 13_000, String(prompt.length));
  assert.ok(prompt.includes('note-199 ') && !prompt.includes('note-0 '));
  assert.ok(prompt.indexOf('note-198 ') < prompt.indexOf('note-199 '), 'oldest first');
});
