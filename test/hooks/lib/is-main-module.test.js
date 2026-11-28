import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { isMainModule } from '../../../src/hooks/lib/is-main-module.js';

test('isMainModule is true when argv[1] is the exact same file as the module', () => {
  const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'loci-main-')), 'script.js');
  fs.writeFileSync(file, '');
  const moduleUrl = `file://${file}`;
  assert.strictEqual(isMainModule(moduleUrl, [process.execPath, file]), true);
});

test('isMainModule is true when argv[1] reaches the module through a symlinked directory (a plugin install path is often one)', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'loci-real-'));
  const file = path.join(dir, 'script.js');
  fs.writeFileSync(file, '');
  const linkDir = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'loci-link-')), 'linked');
  fs.symlinkSync(dir, linkDir);
  const viaSymlink = path.join(linkDir, 'script.js');

  const moduleUrl = `file://${file}`;
  assert.strictEqual(isMainModule(moduleUrl, [process.execPath, viaSymlink]), true);
});

test('isMainModule is true even when the path contains a space (a plugin install dir with a space in it)', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'loci space '));
  const file = path.join(dir, 'script.js');
  fs.writeFileSync(file, '');
  const moduleUrl = `file://${encodeURI(file)}`; // import.meta.url percent-encodes spaces
  assert.strictEqual(isMainModule(moduleUrl, [process.execPath, file]), true);
});

test('isMainModule is false for a different file', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'loci-other-'));
  const file = path.join(dir, 'script.js');
  const other = path.join(dir, 'other.js');
  fs.writeFileSync(file, '');
  fs.writeFileSync(other, '');
  assert.strictEqual(isMainModule(`file://${file}`, [process.execPath, other]), false);
});

test('isMainModule is false when argv[1] is missing (e.g. imported, not run directly)', () => {
  assert.strictEqual(isMainModule('file:///anything.js', [process.execPath]), false);
});
