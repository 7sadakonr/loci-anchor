export const DEFAULT_PORT = 47475;

/** LOCI_PORT moves the worker and every client, e.g. to test beside a live one. */
export function resolvePort(env = process.env) {
  const port = Number(env.LOCI_PORT);
  return Number.isInteger(port) && port >= 1 && port <= 65535 ? port : DEFAULT_PORT;
}

export const WORKER_PORT = resolvePort();
export const BASE_URL = `http://127.0.0.1:${WORKER_PORT}`;
