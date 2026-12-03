import test from 'node:test';
import assert from 'node:assert/strict';
import { openDatabase } from '../../src/worker/db.js';
import { compressProject } from '../../src/worker/compress.js';

function seedProject(db, slug) {
  db.prepare('INSERT INTO projects (slug, path, git_remote) VALUES (?, NULL, NULL)').run(slug);
  return db.prepare('SELECT * FROM projects WHERE slug=?').get(slug).id;
}

function seedRawEvents(db, projectId, events) {
  for (const e of events) {
    db.prepare(
      'INSERT INTO raw_events (project_id, session_id, ts, tool_name, payload, compressed) VALUES (?, ?, ?, ?, ?, 0)'
    ).run(projectId, 's1', new Date().toISOString(), e.tool, e.payload);
  }
}

test('compressProject turns raw_events into tagged observations and marks them compressed', async () => {
  const db = openDatabase(':memory:');
  const projectId = seedProject(db, 'demo');
  seedRawEvents(db, projectId, [{ tool: 'Edit', payload: 'switched auth to cookies' }]);

  const fakeClaude = async () => JSON.stringify({
    observations: [
      { file: 'src/auth.ts', kind: 'decision', status: 'resolved', source: 'direct', text: 'Switched auth from JWT to cookies', planRef: null },
    ],
  });

  const n = await compressProject(db, projectId, { runClaude: fakeClaude });
  assert.strictEqual(n, 1);

  const obs = db.prepare('SELECT * FROM observations WHERE project_id=?').get(projectId);
  assert.strictEqual(obs.kind, 'decision');
  assert.strictEqual(obs.file, 'src/auth.ts');
  assert.strictEqual(obs.source, 'direct');

  const remaining = db.prepare('SELECT COUNT(*) AS c FROM raw_events WHERE compressed=0 AND project_id=?').get(projectId).c;
  assert.strictEqual(remaining, 0);
});

test('compressProject inserts nothing and does not throw on malformed model output', async () => {
  const db = openDatabase(':memory:');
  const projectId = seedProject(db, 'demo2');
  seedRawEvents(db, projectId, [{ tool: 'Edit', payload: 'x' }]);

  let logged = false;
  const n = await compressProject(db, projectId, {
    runClaude: async () => 'not json',
    logFailure: () => { logged = true; },
  });
  assert.strictEqual(n, 0);
  assert.strictEqual(logged, true);
});

test('compressProject parses JSON the model wrapped in a ```json fence (a common real-world shape)', async () => {
  const db = openDatabase(':memory:');
  const projectId = seedProject(db, 'demo-fenced');
  seedRawEvents(db, projectId, [{ tool: 'Edit', payload: 'switched auth to cookies' }]);

  const fenced = [
    '```json',
    JSON.stringify({ observations: [{ file: 'a.ts', kind: 'capture', status: 'open', source: 'direct', text: 'x', planRef: null }] }),
    '```',
  ].join('\n');

  const n = await compressProject(db, projectId, { runClaude: async () => fenced });
  assert.strictEqual(n, 1);
});

test('compressProject logs (and does not throw) when runClaude itself rejects', async () => {
  const db = openDatabase(':memory:');
  const projectId = seedProject(db, 'demo-reject');
  seedRawEvents(db, projectId, [{ tool: 'Edit', payload: 'x' }]);

  let loggedErr = null;
  const n = await compressProject(db, projectId, {
    runClaude: async () => { throw new Error('claude -p failed'); },
    logFailure: (err) => { loggedErr = err; },
  });
  assert.strictEqual(n, 0);
  assert.ok(loggedErr && loggedErr.message.includes('claude -p failed'));
});

test('compressProject serializes concurrent calls for the same project so raw_events are never double-compressed', async () => {
  const db = openDatabase(':memory:');
  const projectId = seedProject(db, 'demo-concurrent');
  seedRawEvents(
    db,
    projectId,
    Array.from({ length: 5 }, (_, i) => ({ tool: 'Edit', payload: `change ${i}` }))
  );

  let callCount = 0;
  const slowClaude = async () => {
    callCount++;
    await new Promise((resolve) => setTimeout(resolve, 20));
    return JSON.stringify({
      observations: [{ file: 'f.ts', kind: 'capture', status: 'open', source: 'direct', text: 'batch', planRef: null }],
    });
  };

  const [a, b] = await Promise.all([
    compressProject(db, projectId, { runClaude: slowClaude }),
    compressProject(db, projectId, { runClaude: slowClaude }),
  ]);

  // Only the first call should have found work to do; the second, running
  // after the first finished, should see nothing left to compress.
  assert.strictEqual(a + b, 1);
  assert.strictEqual(callCount, 1);
  const obsCount = db.prepare('SELECT COUNT(*) AS c FROM observations WHERE project_id=?').get(projectId).c;
  assert.strictEqual(obsCount, 1);
});

const reply = (observations) => async () => JSON.stringify({ observations });
const count = (db, sql) => db.prepare(`SELECT COUNT(*) AS c FROM ${sql}`).get().c;

function setup(events = [{ tool: 'Edit', payload: 'x' }]) {
  const db = openDatabase(':memory:');
  const projectId = seedProject(db, 'demo');
  seedRawEvents(db, projectId, events);
  return { db, projectId };
}

test('compressProject skips unusable items and defaults wrong-typed fields instead of failing half way', async () => {
  const { db, projectId } = setup();
  const n = await compressProject(db, projectId, {
    runClaude: reply([
      { text: 'ok' },
      null,
      { text: { nested: true } },
      { text: '   ' },
      { text: 'odd fields', file: ['a', 'b'], kind: 7, status: 'nope', source: {}, planRef: [] },
    ]),
  });

  assert.strictEqual(n, 2);
  const odd = db.prepare("SELECT * FROM observations WHERE text='odd fields'").get();
  assert.deepStrictEqual(
    [odd.file, odd.kind, odd.status, odd.source, odd.plan_ref],
    [null, 'capture', 'open', 'direct', null]
  );
  assert.strictEqual(count(db, 'raw_events WHERE compressed=0'), 0);
});

test('compressProject rolls back every insert and does not throw when the database write fails part way', async () => {
  const { db, projectId } = setup();
  db.exec(
    "CREATE TRIGGER boom BEFORE INSERT ON observations WHEN NEW.text='bad' BEGIN SELECT RAISE(ABORT, 'disk trouble'); END"
  );
  let logged = null;
  const n = await compressProject(db, projectId, {
    runClaude: reply([{ text: 'first' }, { text: 'bad' }]),
    logFailure: (err) => { logged = err; },
  });

  assert.strictEqual(n, 0);
  assert.match(logged.message, /disk trouble/);
  assert.strictEqual(count(db, 'observations'), 0);
  assert.strictEqual(count(db, 'raw_events WHERE compressed=0'), 1);
});

test('compressProject treats an empty observations list as done', async () => {
  const { db, projectId } = setup();
  await compressProject(db, projectId, { runClaude: reply([]) });
  assert.strictEqual(count(db, 'raw_events WHERE compressed=0'), 0);
});

test('compressProject parses braces and escaped quotes inside JSON strings', async () => {
  const { db, projectId } = setup();
  const n = await compressProject(db, projectId, {
    runClaude: reply([{ text: 'fix stray } in parser, said "done" \\' }]),
  });
  assert.strictEqual(n, 1);
});

test('compressProject sends at most 20 events per call', async () => {
  const { db, projectId } = setup(Array.from({ length: 45 }, (_, i) => ({ tool: 'Edit', payload: `change-${i};` })));
  const sizes = [];
  await compressProject(db, projectId, {
    runClaude: async (prompt) => {
      sizes.push(prompt.match(/change-\d+;/g).length);
      return JSON.stringify({ observations: [] });
    },
  });
  assert.deepStrictEqual(sizes, [20, 20, 5]);
});

test('compressProject keeps each call under 60,000 characters of events', async () => {
  const { db, projectId } = setup(Array.from({ length: 10 }, () => ({ tool: 'Read', payload: 'y'.repeat(14_000) })));
  const lengths = [];
  await compressProject(db, projectId, {
    runClaude: async (prompt) => {
      lengths.push(prompt.length);
      return JSON.stringify({ observations: [] });
    },
  });
  assert.strictEqual(lengths.length, 3);
  assert.ok(lengths.every((length) => length < 61_000));
});

test('compressProject never mixes sessions in one call and files observations under the right one', async () => {
  const { db, projectId } = setup([]);
  const add = db.prepare(
    "INSERT INTO raw_events (project_id, session_id, ts, tool_name, payload, compressed) VALUES (?, ?, '', 'Edit', ?, 0)"
  );
  add.run(projectId, 'sess-a', 'from-a');
  add.run(projectId, 'sess-b', 'from-b');
  add.run(projectId, 'sess-a', 'more-a');

  await compressProject(db, projectId, {
    runClaude: async (prompt) =>
      JSON.stringify({ observations: [{ text: prompt.includes('from-b') ? 'B' : 'A' }] }),
  });

  const rows = db.prepare('SELECT session_id, text FROM observations ORDER BY text').all();
  assert.deepStrictEqual(rows.map((r) => `${r.session_id}:${r.text}`), ['sess-a:A', 'sess-b:B']);
});

test('compressProject parks a batch after 3 unusable replies so later events are not blocked', async () => {
  const { db, projectId } = setup([{ tool: 'Edit', payload: 'poison' }]);
  const runClaude = async (prompt) =>
    prompt.includes('poison') ? 'not json' : JSON.stringify({ observations: [{ text: 'good' }] });
  const deps = { runClaude, logFailure: () => {} };

  await compressProject(db, projectId, deps);
  await compressProject(db, projectId, deps);
  assert.strictEqual(count(db, 'raw_events WHERE compressed=0'), 1);

  db.prepare(
    "INSERT INTO raw_events (project_id, session_id, ts, tool_name, payload, compressed) VALUES (?, 's2', '', 'Edit', 'fine', 0)"
  ).run(projectId);
  const n = await compressProject(db, projectId, deps);

  assert.strictEqual(n, 1);
  assert.strictEqual(count(db, 'raw_events WHERE compressed=2'), 1);
});

test('compressProject never parks events because claude itself could not run', async () => {
  const { db, projectId } = setup();
  const deps = { runClaude: async () => { throw new Error('offline'); }, logFailure: () => {} };
  for (let i = 0; i < 5; i++) await compressProject(db, projectId, deps);
  assert.strictEqual(count(db, 'raw_events WHERE compressed=0'), 1);
});

// A batch too big or odd to finish in time would otherwise block the backlog.
test('compressProject parks a batch that times out 3 times', async () => {
  const { db, projectId } = setup();
  const timeout = Object.assign(new Error('Command failed'), { killed: true });
  const deps = { runClaude: async () => { throw timeout; }, logFailure: () => {} };
  for (let i = 0; i < 3; i++) await compressProject(db, projectId, deps);
  assert.strictEqual(count(db, 'raw_events WHERE compressed=2'), 1);
});

test('compressProject asks for Thai and English keywords and stores them', async () => {
  const { db, projectId } = setup();
  let prompt = '';
  await compressProject(db, projectId, {
    runClaude: async (p) => {
      prompt = p;
      return JSON.stringify({ observations: [{ text: 'a', keywords: ['ติดตั้ง', 'install', 7, ' '] }] });
    },
  });
  assert.match(prompt, /keywords/);
  assert.match(prompt, /Thai/);
  assert.strictEqual(db.prepare('SELECT keywords FROM observations').get().keywords, 'ติดตั้ง install');
});

test('compressProject still stores a memory whose keywords are missing or malformed', async () => {
  const { db, projectId } = setup();
  const n = await compressProject(db, projectId, {
    runClaude: reply([{ text: 'none' }, { text: 'object', keywords: { a: 1 } }, { text: 'long', keywords: 'k'.repeat(900) }]),
  });
  assert.strictEqual(n, 3);
  const lengths = db.prepare('SELECT length(keywords) AS n FROM observations ORDER BY id').all().map((r) => r.n);
  assert.deepStrictEqual(lengths, [0, 0, 500]);
});

test('compressProject keeps an instruction observation and shows the model the UserPrompt event', async () => {
  const db = openDatabase(':memory:');
  const projectId = seedProject(db, 'demo');
  seedRawEvents(db, projectId, [{ tool: 'UserPrompt', payload: '(standing instruction) ต่อไปนี้เขียน PR เป็นภาษาไทย' }]);
  let prompt = '';
  await compressProject(db, projectId, {
    runClaude: async (p) => {
      prompt = p;
      return JSON.stringify({
        observations: [{ file: null, kind: 'instruction', status: 'open', source: 'direct', text: 'Write PRs in Thai ("เขียน PR เป็นภาษาไทย")', planRef: null }],
      });
    },
    logFailure: () => {},
  });
  assert.ok(prompt.includes('[UserPrompt] (standing instruction)'));
  assert.strictEqual(db.prepare('SELECT kind FROM observations').get().kind, 'instruction');
});

test('compressProject writes memories in English unless LOCI_LANG says otherwise', async () => {
  const { db, projectId } = setup();
  const prompts = [];
  const deps = { runClaude: async (p) => { prompts.push(p); return JSON.stringify({ observations: [] }); } };
  const before = process.env.LOCI_LANG;
  try {
    delete process.env.LOCI_LANG;
    await compressProject(db, projectId, deps);
    process.env.LOCI_LANG = 'ja';
    db.prepare('UPDATE raw_events SET compressed=0').run();
    await compressProject(db, projectId, deps);
  } finally {
    if (before === undefined) delete process.env.LOCI_LANG; else process.env.LOCI_LANG = before;
  }
  assert.match(prompts[0], /Write "text" in English\./);
  assert.match(prompts[0], /instruction in English followed/);
  assert.match(prompts[1], /Write "text" in Japanese\./);
  assert.match(prompts[1], /Japanese, Thai and English/);
});
