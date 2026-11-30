import { postWithTimeout } from './post-with-timeout.js';
import { tokenHeaders } from './token.js';

export const SIGNAL_URL = 'http://127.0.0.1:47475/signal';
// These run while the person waits for their message to go through.
const TIMEOUT_MS = 1000;

/** Offers a learning signal to the worker, which stores it only if learning is on. */
export function postSignal(url, body) {
  return postWithTimeout(url, body, TIMEOUT_MS, tokenHeaders());
}
