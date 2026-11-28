import test from 'node:test';
import assert from 'node:assert/strict';
import { testServer, postJson } from '../../helpers/test-server.js';
import { register as registerSession } from '../../../src/worker/routes/session.js';

test('POST /session/open is idempotent for the same sessionId', async () => {
  const { server, db } = testServer(registerSession);
  await postJson(server, '/session/open', { projectSlug: 'demo', sessionId: 's1' });
  await postJson(server, '/session/open', { projectSlug: 'demo', sessionId: 's1' });
  const count = db.prepare('SELECT COUNT(*) AS c FROM sessions WHERE id=?').get('s1').c;
  assert.strictEqual(count, 1);
  server.close();
});
