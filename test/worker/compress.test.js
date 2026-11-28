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

  const n = await compressProject(db, projectId, { runClaude: async () => 'not json' });
  assert.strictEqual(n, 0);
});
