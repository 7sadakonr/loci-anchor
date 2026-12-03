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
 * The secret every request to the worker carries. Readable only by this user, so
 * web pages and other accounts that can reach the local port can't use it.
 * Processes running as this user still can.
 */
export function ensureToken(file = TOKEN_PATH) {
  const existing = readToken(file);
  if (existing) return existing;
  fs.mkdirSync(path.dirname(file), { recursive: true });
  // Written beside the target and linked into place, so a hook and the worker
  // starting together agree on one token and neither reads a half-written file.
  const tmp = `${file}.${process.pid}.${crypto.randomBytes(4).toString('hex')}.tmp`;
  const fresh = crypto.randomBytes(32).toString('hex');
  fs.writeFileSync(tmp, fresh, { flag: 'wx', mode: 0o600 });
  try {
    fs.linkSync(tmp, file);
  } catch (err) {
    if (err.code === 'EEXIST') {
      if (!readToken(file)) fs.renameSync(tmp, file); // an empty leftover
    } else {
      writeIfAbsent(file, fresh); // a file system without hard links
    }
  } finally {
    fs.rmSync(tmp, { force: true });
  }
  return readToken(file);
}

function writeIfAbsent(file, text) {
  try {
    fs.writeFileSync(file, text, { flag: 'wx', mode: 0o600 });
  } catch (err) {
    if (err.code !== 'EEXIST') throw err;
  }
}

/** The header for a request to the worker, creating the token on first use. */
export function tokenHeaders() {
  try {
    return { [TOKEN_HEADER]: ensureToken() };
  } catch {
    return {}; // the worker refuses the request, which the caller reports
  }
}
