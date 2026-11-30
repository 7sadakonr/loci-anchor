import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

export const TOKEN_PATH = path.join(os.homedir(), '.loci', 'token');
export const TOKEN_HEADER = 'x-loci-token';

export function readToken(file = TOKEN_PATH) {
  try {
    return fs.readFileSync(file, 'utf8').trim();
  } catch {
    return '';
  }
}

/**
 * The secret that lets Loci's own hooks and CLI write habits and learning
 * signals. Readable only by this user, so web pages and other accounts that
 * can reach the local port can't. Processes running as this user still can.
 */
export function ensureToken(file = TOKEN_PATH) {
  const existing = readToken(file);
  if (existing) return existing;
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.rmSync(file, { force: true }); // an empty leftover
  try {
    fs.writeFileSync(file, crypto.randomBytes(32).toString('hex'), { flag: 'wx', mode: 0o600 });
  } catch (err) {
    if (err.code !== 'EEXIST') throw err; // another process just created it
  }
  return readToken(file);
}

export function tokenHeaders() {
  const token = readToken();
  return token ? { [TOKEN_HEADER]: token } : {};
}
