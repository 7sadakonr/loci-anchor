import { createApp, buildServer } from '../../src/worker/server.js';
import { openDatabase } from '../../src/worker/db.js';
import { TOKEN_HEADER } from '../../src/hooks/lib/token.js';

export const TEST_TOKEN = 'test-token';
const tokens = new Map(); // baseUrl -> that server's token

/**
 * Spins up an in-memory-DB HTTP server for route tests, with any number of
 * route modules' `register(app, db)` functions applied on top of the
 * built-in routes (currently just /health). Any plain-object argument
 * (instead of a function) is merged into every route handler's ctx — e.g.
 * `testServer(registerSummarize, { runClaude: fakeClaude })` — mirroring
 * how startServer merges in a real `scheduler`. The worker gets TEST_TOKEN
 * unless an object argument names `token` (even as undefined).
 * Returns { server, db, baseUrl }. Callers close the server when done.
 */
export function testServer(...args) {
  const registerFns = args.filter((a) => typeof a === 'function');
  const extraCtx = Object.assign({}, ...args.filter((a) => typeof a === 'object' && a !== null));
  if (!('token' in extraCtx)) extraCtx.token = TEST_TOKEN;
  const db = openDatabase(':memory:');
  const app = createApp();
  for (const fn of registerFns) fn(app, db);
  const server = buildServer(app, db, extraCtx);
  server.listen(0);
  const baseUrl = `http://127.0.0.1:${server.address().port}`;
  tokens.set(baseUrl, extraCtx.token);
  return { server, db, baseUrl };
}

const baseOf = (server) => (typeof server === 'string' ? server : `http://127.0.0.1:${server.address().port}`);

export function authHeaders(server) {
  const token = tokens.get(baseOf(server));
  return token ? { [TOKEN_HEADER]: token } : {};
}

export async function postJson(server, pathname, body) {
  return fetch(`${baseOf(server)}${pathname}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...authHeaders(server) },
    body: JSON.stringify(body),
  });
}

export async function getJson(server, pathname) {
  const res = await fetch(`${baseOf(server)}${pathname}`, { headers: authHeaders(server) });
  return res.json();
}
