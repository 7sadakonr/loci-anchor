import { postWithTimeout } from './post-with-timeout.js';
import { tokenHeaders } from './token.js';
import { BASE_URL } from '../../port.js';

export const SIGNAL_URL = `${BASE_URL}/signal`;
// These run while the person waits for their message to go through.
const TIMEOUT_MS = 1000;

/** Offers a learning signal to the worker, which stores it only if learning is on. */
export function postSignal(url, body) {
  return postWithTimeout(url, body, TIMEOUT_MS, tokenHeaders());
}
