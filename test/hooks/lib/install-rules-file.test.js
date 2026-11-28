import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { installRulesFile } from '../../../src/hooks/lib/install-rules-file.js';

// The SessionStart banner now points at ~/.loci/RULES-AND-TOOLS.md (spec's
// documented format), so the plugin's own copy of that file (shipped at
// skills/loci/RULES-AND-TOOLS.md) needs to actually land there — otherwise
// the banner's pointer is a dead link on a fresh install.
test('installRulesFile copies the plugin\'s RULES-AND-TOOLS.md to the given destination when missing', () => {
  const sourceDir = fs.mkdtempSync(path.join(os.tmpdir(), 'loci-src-'));
  const sourceFile = path.join(sourceDir, 'RULES-AND-TOOLS.md');
  fs.writeFileSync(sourceFile, '# Rules\n');
  const destDir = fs.mkdtempSync(path.join(os.tmpdir(), 'loci-dest-'));
  const destFile = path.join(destDir, 'RULES-AND-TOOLS.md');

  installRulesFile(sourceFile, destFile);

  assert.strictEqual(fs.readFileSync(destFile, 'utf8'), '# Rules\n');
});

test('installRulesFile re-copies when the shipped source has changed (keeps the installed copy in sync with plugin updates)', () => {
  const sourceDir = fs.mkdtempSync(path.join(os.tmpdir(), 'loci-src-'));
  const sourceFile = path.join(sourceDir, 'RULES-AND-TOOLS.md');
  const destDir = fs.mkdtempSync(path.join(os.tmpdir(), 'loci-dest-'));
  const destFile = path.join(destDir, 'RULES-AND-TOOLS.md');
  fs.writeFileSync(destFile, 'old content');
  fs.writeFileSync(sourceFile, 'new content');

  installRulesFile(sourceFile, destFile);

  assert.strictEqual(fs.readFileSync(destFile, 'utf8'), 'new content');
});

test('installRulesFile is a silent no-op if the source file does not exist (never breaks SessionStart)', () => {
  const destDir = fs.mkdtempSync(path.join(os.tmpdir(), 'loci-dest-'));
  const destFile = path.join(destDir, 'RULES-AND-TOOLS.md');
  assert.doesNotThrow(() => installRulesFile('/nonexistent/RULES-AND-TOOLS.md', destFile));
  assert.strictEqual(fs.existsSync(destFile), false);
});
