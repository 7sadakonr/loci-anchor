import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { ensureToken, readToken } from '../../../src/hooks/lib/token.js';

test('ensureToken creates one owner-only secret and keeps returning it', () => {
  const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'loci-token-')), 'sub', 'token');
  assert.strictEqual(readToken(file), '');
  const token = ensureToken(file);
  assert.match(token, /^[0-9a-f]{64}$/);
  assert.strictEqual(ensureToken(file), token);
  assert.strictEqual(readToken(file), token);
  if (process.platform !== 'win32') assert.strictEqual(fs.statSync(file).mode & 0o777, 0o600);
});
