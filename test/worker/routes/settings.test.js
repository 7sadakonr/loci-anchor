import test from 'node:test';
import assert from 'node:assert/strict';
import { testServer, getJson, postJson } from '../../helpers/test-server.js';
import { register } from '../../../src/worker/routes/settings.js';
import { pageStamp } from '../../../src/worker/lib/page-stamp.js';
import { chosenModel } from '../../../src/worker/lib/settings.js';

test('the model is haiku until another is chosen, and the choice is kept', async () => {
  const { server, db } = testServer(register, { env: {} });
  assert.deepStrictEqual(await getJson(server, '/settings'), { model: 'haiku', fixedBy: null });
  const before = pageStamp(db, 'demo');
  assert.deepStrictEqual(await (await postJson(server, '/settings', { model: 'sonnet' })).json(), { saved: true, model: 'sonnet' });
  assert.deepStrictEqual(await getJson(server, '/settings'), { model: 'sonnet', fixedBy: null });
  assert.strictEqual(chosenModel(db), 'sonnet');
  assert.notStrictEqual(pageStamp(db, 'demo'), before);
  server.close();
});

test('only the offered models are saved or read back', async () => {
  const { server, db } = testServer(register, { env: {} });
  for (const model of ['opus', '--dangerously-skip-permissions', '', 7, undefined]) {
    assert.deepStrictEqual(await (await postJson(server, '/settings', { model })).json(), { saved: false, model: 'haiku' });
  }
  db.prepare("INSERT INTO meta (key, value) VALUES ('model', '--tools')").run();
  assert.strictEqual(chosenModel(db), 'haiku');
  server.close();
});

test('a model set by LOCI_MODEL is reported as fixed', async () => {
  const { server } = testServer(register, { env: { LOCI_MODEL: 'opus' } });
  assert.deepStrictEqual(await getJson(server, '/settings'), { model: 'haiku', fixedBy: 'opus' });
  server.close();
});
