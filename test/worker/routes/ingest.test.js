import test from 'node:test';
import assert from 'node:assert/strict';
import { testServer, postJson } from '../../helpers/test-server.js';
import { register as registerIngest } from '../../../src/worker/routes/ingest.js';

test('POST /ingest creates the project row if missing and inserts a raw_events row', async () => {
  const { server, db } = testServer(registerIngest);
  const res = await postJson(server, '/ingest', { projectSlug: 'demo', sessionId: 's1', tool: 'Edit', payload: 'hello' });
  assert.strictEqual(res.status, 204);
  const proj = db.prepare('SELECT * FROM projects WHERE slug=?').get('demo');
  assert.ok(proj);
  const row = db.prepare('SELECT * FROM raw_events WHERE project_id=?').get(proj.id);
  assert.strictEqual(row.tool_name, 'Edit');
  assert.strictEqual(row.compressed, 0);
  server.close();
});
