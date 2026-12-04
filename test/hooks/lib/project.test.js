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

const slugOf = (dir) => path.resolve(dir).replace(/[/\\]+/g, '-').replace(/[^a-zA-Z0-9._-]/g, '-').replace(/^-+|-+$/g, '');

function makeLocalRepo(parent = os.tmpdir()) {
  const dir = fs.mkdtempSync(path.join(parent, 'loci-local-'));
  execFileSync('git', ['init', '-q'], { cwd: dir });
  const sub = path.join(dir, 'src', 'deep');
  fs.mkdirSync(sub, { recursive: true });
  return { dir, sub };
}

test('a subfolder of a repo without a remote belongs to the repo', () => {
  const { dir, sub } = makeLocalRepo();
  assert.deepStrictEqual(resolveProjectSlug(sub), { slug: slugOf(dir), path: dir, gitRemote: null, isGit: true });
});

test('a subfolder of a cloned repo reports the repo root as the project path', () => {
  const dir = makeFixtureRepoWithRemote();
  fs.mkdirSync(path.join(dir, 'web'));
  const result = resolveProjectSlug(path.join(dir, 'web'));
  assert.strictEqual(result.slug, 'github.com-7sadakonr-Nyeta');
  assert.strictEqual(result.path, dir);
});

test('a home folder kept in git does not swallow the folders under it', () => {
  const { dir: home, sub } = makeLocalRepo();
  const result = resolveProjectSlug(sub, { home });
  assert.strictEqual(result.slug, slugOf(sub));
  assert.strictEqual(result.path, sub);
});

test('a folder outside git is its own project', () => {
  const dir = makeFixturePlainDir();
  assert.deepStrictEqual(resolveProjectSlug(dir), { slug: slugOf(dir), path: dir, gitRemote: null, isGit: false });
});
