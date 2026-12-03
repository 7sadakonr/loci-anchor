import { tokenHeaders } from './token.js';

const DEFAULT_TIMEOUT_MS = 3000;

/**
 * POSTs JSON with a hard timeout, so a hung or badly overloaded worker can
 * never hang the turn indefinitely — found as a real risk in final review
 * (Stop/SessionEnd must respect their time budgets even if the worker
 * itself misbehaves, not just when it's unreachable).
 */
export async function postWithTimeout(url, body, timeoutMs = DEFAULT_TIMEOUT_MS, headers = {}) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...tokenHeaders(), ...headers },
      body: JSON.stringify(body),
      signal: controller.signal,
    });
  } finally {
    clearTimeout(timer);
  }
}
