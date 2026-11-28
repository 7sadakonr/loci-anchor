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
