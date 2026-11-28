import { createApp, buildServer } from '../../src/worker/server.js';
import { openDatabase } from '../../src/worker/db.js';

/**
 * Spins up an in-memory-DB HTTP server for route tests, with any number of
 * route modules' `register(app, db)` functions applied on top of the
 * built-in routes (currently just /health). Returns { server, db, baseUrl }.
 * Callers are responsible for calling `server.close()` when done.
 */
export function testServer(...registerFns) {
  const db = openDatabase(':memory:');
  const app = createApp();
  for (const fn of registerFns) fn(app, db);
  const server = buildServer(app, db);
  server.listen(0);
  return {
    server,
    db,
    baseUrl: `http://127.0.0.1:${server.address().port}`,
  };
}

export async function postJson(server, pathname, body) {
  const baseUrl = typeof server === 'string' ? server : `http://127.0.0.1:${server.address().port}`;
  return fetch(`${baseUrl}${pathname}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
}

export async function getJson(server, pathname) {
  const baseUrl = typeof server === 'string' ? server : `http://127.0.0.1:${server.address().port}`;
  const res = await fetch(`${baseUrl}${pathname}`);
  return res.json();
}
