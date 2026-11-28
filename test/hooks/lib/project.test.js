import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { resolveProjectSlug } from '../../../src/hooks/lib/project.js';

function makeFixtureRepoWithRemote() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'loci-repo-'));
  execFileSync('git', ['init', '-q'], { cwd: dir });
  execFileSync('git', ['remote', 'add', 'origin', 'git@github.com:7sadakonr/Nyeta.git'], { cwd: dir });
  return dir;
}

function makeFixturePlainDir() {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'loci-plain-'));
}

test('uses git remote URL when present', () => {
  const fixtureRepoWithRemote = makeFixtureRepoWithRemote();
  const result = resolveProjectSlug(fixtureRepoWithRemote);
  assert.strictEqual(result.gitRemote, 'git@github.com:7sadakonr/Nyeta.git');
  assert.strictEqual(result.slug, 'github.com-7sadakonr-Nyeta');
});

test('falls back to absolute path when there is no git remote or no git at all', () => {
  const fixturePlainDir = makeFixturePlainDir();
  const result = resolveProjectSlug(fixturePlainDir);
  assert.strictEqual(result.gitRemote, null);
  assert.ok(result.slug.length > 0);
  // same directory always yields the same slug
  assert.strictEqual(resolveProjectSlug(fixturePlainDir).slug, result.slug);
});
