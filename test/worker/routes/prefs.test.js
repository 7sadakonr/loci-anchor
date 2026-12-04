import test from 'node:test';
import assert from 'node:assert/strict';
import { testServer } from '../../helpers/test-server.js';
import { register as registerPrefs } from '../../../src/worker/routes/prefs.js';
import { register as registerSignal } from '../../../src/worker/routes/signal.js';
import { register as registerSettings } from '../../../src/worker/routes/settings.js';
import { register as registerClose } from '../../../src/worker/routes/close.js';

const TOKEN = 'test-token';

function start(extra = {}) {
  const app = testServer(registerPrefs, registerSignal, registerClose, registerSettings, { token: TOKEN, ...extra });
  const base = `http://127.0.0.1:${app.server.address().port}`;
  const call = async (pathname, body, token = TOKEN) => {
    const res = await fetch(base + pathname, {
      method: body ? 'POST' : 'GET',
      headers: { 'Content-Type': 'application/json', ...(token ? { 'x-loci-token': token } : {}) },
      body: body ? JSON.stringify(body) : undefined,
    });
    return { status: res.status, json: res.status === 204 ? null : await res.json() };
  };
  return { ...app, call };
}

const ROUTES = [
  ['/prefs'], ['/prefs/add', { text: 'x' }], ['/prefs/edit', { id: 1, text: 'x' }], ['/prefs/remove', { id: 1 }],
  ['/prefs/decide', { id: 1, status: 'approved' }], ['/learning', { on: true }], ['/signal', { kind: 'prompt' }],
  ['/settings'], ['/settings', { model: 'sonnet' }],
];

test('preference and signal routes refuse a missing or wrong token', async () => {
  const { server, db, call } = start();
  for (const [pathname, body] of ROUTES) {
    assert.strictEqual((await call(pathname, body, null)).status, 403, pathname);
    assert.strictEqual((await call(pathname, body, 'wrong-token')).status, 403, pathname);
  }
  assert.strictEqual(db.prepare('SELECT COUNT(*) AS c FROM preferences').get().c, 0);
  server.close();
});

test('they refuse everyone when the worker has no token', async () => {
  const { server, call } = start({ token: undefined });
  assert.strictEqual((await call('/prefs/add', { text: 'x' }, null)).status, 403);
  server.close();
});

test('add, list, edit, decide and remove a preference', async () => {
  const { server, call } = start();
  assert.deepStrictEqual((await call('/prefs/add', { text: ' Answer in Thai ' })).json, { id: 1 });
  assert.deepStrictEqual((await call('/prefs')).json, {
    learning: false,
    limit: 10,
    preferences: [{ id: 1, text: 'Answer in Thai', status: 'approved', explicit: 1, sessions: 0 }],
  });
  assert.deepStrictEqual((await call('/prefs/edit', { id: 1, text: 'Thai only' })).json, {
    updated: true, previous: 'Answer in Thai',
  });
  assert.deepStrictEqual((await call('/prefs/decide', { id: 1, status: 'rejected' })).json, {
    updated: true, text: 'Thai only',
  });
  assert.deepStrictEqual((await call('/prefs/decide', { id: 1, status: 'bogus' })).json, { updated: false });
  assert.deepStrictEqual((await call('/prefs/remove', { id: 1 })).json, { deleted: true, previous: 'Thai only' });
  assert.deepStrictEqual((await call('/prefs/remove', { id: 1 })).json, { deleted: false });
  server.close();
});

test('signals are stored only after learning is switched on, and closing the session learns', async () => {
  const backgroundTasks = [];
  let calls = 0;
  const { server, db, call } = start({
    backgroundTasks,
    runClaude: async () => { calls++; return '{"matches":[],"new":[{"text":"Plans first"}]}'; },
  });
  const send = () => call('/signal', { sessionId: 's1', kind: 'prompt', text: 'hello', permissionMode: 'plan' });
  await send();
  assert.strictEqual(db.prepare('SELECT COUNT(*) AS c FROM signals').get().c, 0);

  await call('/learning', { on: true });
  for (let i = 0; i < 3; i++) await send();
  await call('/signal', { sessionId: 's1', kind: 'nonsense', text: 'x' });
  assert.strictEqual(db.prepare('SELECT COUNT(*) AS c FROM signals').get().c, 3);

  await call('/session/close', { sessionId: 's1' });
  await Promise.all(backgroundTasks);
  assert.strictEqual(calls, 1);
  assert.strictEqual((await call('/prefs')).json.preferences[0].text, 'Plans first');
  server.close();
});
