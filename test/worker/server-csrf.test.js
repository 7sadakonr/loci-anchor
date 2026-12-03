import test from 'node:test';
import assert from 'node:assert/strict';
import { testServer, TEST_TOKEN } from '../helpers/test-server.js';

// Final-review finding I5: the worker listens on 127.0.0.1 with no auth,
// so without these checks a malicious web page the user has open in a
// browser tab could POST to it directly (a classic CSRF/DNS-rebinding-style
// attack against a local service) — a plain HTML form targeting
// http://127.0.0.1:47475/session/summarize submits as
// application/x-www-form-urlencoded with no Origin control by default.
// Requiring an application/json body (forms can't send that) and
// rejecting any cross-origin Origin header closes that off.
function registerEcho(app) {
  app.post('/echo', (ctx, res) => {
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ ok: true, body: ctx.body }));
  });
}

test('POST without a Content-Type: application/json body is rejected', async () => {
  const { server } = testServer(registerEcho);
  try {
    const res = await fetch(`http://127.0.0.1:${server.address().port}/echo`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: 'sessionId=s1',
    });
    assert.strictEqual(res.status, 415);
  } finally {
    server.close();
  }
});

test('POST with no Content-Type header at all is rejected', async () => {
  const { server } = testServer(registerEcho);
  try {
    const res = await fetch(`http://127.0.0.1:${server.address().port}/echo`, {
      method: 'POST',
      body: 'sessionId=s1',
    });
    assert.strictEqual(res.status, 415);
  } finally {
    server.close();
  }
});

test('POST with an Origin header from another site is rejected even with the right Content-Type', async () => {
  const { server } = testServer(registerEcho);
  try {
    const res = await fetch(`http://127.0.0.1:${server.address().port}/echo`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Origin: 'https://evil.example', 'x-loci-token': TEST_TOKEN },
      body: '{}',
    });
    assert.strictEqual(res.status, 403);
  } finally {
    server.close();
  }
});

test('POST with a matching 127.0.0.1 Origin and application/json is accepted', async () => {
  const { server } = testServer(registerEcho);
  try {
    const port = server.address().port;
    const res = await fetch(`http://127.0.0.1:${port}/echo`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Origin: `http://127.0.0.1:${port}`, 'x-loci-token': TEST_TOKEN },
      body: '{}',
    });
    assert.strictEqual(res.status, 200);
  } finally {
    server.close();
  }
});

test('POST with no Origin header at all (non-browser client) and the right Content-Type is accepted', async () => {
  const { server } = testServer(registerEcho);
  try {
    const res = await fetch(`http://127.0.0.1:${server.address().port}/echo`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-loci-token': TEST_TOKEN },
      body: '{}',
    });
    assert.strictEqual(res.status, 200);
  } finally {
    server.close();
  }
});
