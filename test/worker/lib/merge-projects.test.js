import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { DatabaseSync } from 'node:sqlite';
import { openDatabase } from '../../../src/worker/db.js';
import { slugifyPath } from '../../../src/hooks/lib/project.js';
import { mergeProjectsOnce } from '../../../src/worker/lib/merge-projects.js';
import { startServer } from '../../../src/worker/server.js';
import { testServer, getJson } from '../../helpers/test-server.js';
import { register as registerSearch } from '../../../src/worker/routes/search.js';
import { seed } from '../../helpers/seed.js';

const REMOTE = 'git@github.com:me/App.git';
const REMOTE_SLUG = 'github.com-me-App';

function fixtureHome() {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'loci-home-'));
  const make = (...parts) => {
    const dir = path.join(home, ...parts);
    fs.mkdirSync(dir, { recursive: true });
    return dir;
  };
  const clone = make('work', 'tracker', 'monitor');
  execFileSync('git', ['init', '-q'], { cwd: clone });
  execFileSync('git', ['remote', 'add', 'origin', REMOTE], { cwd: clone });
  return { home, make, clone, src: make('work', 'tracker', 'monitor', 'src'), notes: make('notes') };
}

/** One memory per folder; `sessions` folders also get a recorded session. */
function fill(db, folders, { sessions = [] } = {}) {
  for (const folder of folders) {
    const slug = folder.startsWith('github.com') ? folder : slugifyPath(folder);
    seed(db, { slug, text: `memory of ${path.basename(folder)}`, session_id: slug });
    const { id } = db.prepare('SELECT id FROM projects WHERE slug=?').get(slug);
    db.prepare('INSERT INTO raw_events (project_id, session_id, payload) VALUES (?, ?, ?)').run(id, slug, 'p');
    if (sessions.includes(folder)) db.prepare('INSERT INTO sessions (id, project_id) VALUES (?, ?)').run(slug, id);
  }
}

const slugs = (db) => db.prepare('SELECT slug FROM projects ORDER BY slug').all().map((r) => r.slug);
const memoriesOf = (db, slug) =>
  db.prepare('SELECT o.text FROM observations o JOIN projects p ON p.id=o.project_id WHERE p.slug=? ORDER BY o.text').all(slug).map((r) => r.text);

test('folders of one repository merge into it, and so does a gone folder named after one of them', () => {
  const { home, clone, src } = fixtureHome();
  const db = openDatabase(':memory:');
  const gone = `${clone}-web`;
  fill(db, [REMOTE_SLUG, clone, src, gone], { sessions: [clone] });
  mergeProjectsOnce(db, ':memory:', { home });
  assert.deepStrictEqual(slugs(db), [REMOTE_SLUG]);
  assert.deepStrictEqual(memoriesOf(db, REMOTE_SLUG), [
    `memory of ${REMOTE_SLUG}`, 'memory of monitor', 'memory of monitor-web', 'memory of src',
  ]);
  const target = db.prepare('SELECT id FROM projects').get().id;
  for (const table of ['raw_events', 'sessions']) {
    assert.strictEqual(db.prepare(`SELECT COUNT(*) AS c FROM ${table} WHERE project_id<>?`).get(target).c, 0, table);
  }
});

test('a repository never recorded before is made when its folders point at it', () => {
  const { home, src } = fixtureHome();
  const db = openDatabase(':memory:');
  fill(db, [src]);
  mergeProjectsOnce(db, ':memory:', { home });
  assert.deepStrictEqual(
    { ...db.prepare('SELECT slug, git_remote FROM projects').get() },
    { slug: REMOTE_SLUG, git_remote: REMOTE }
  );
});

test('a folder with no session of its own joins the nearest project above it, through gone folders too', () => {
  const { home, make, notes } = fixtureHome();
  const db = openDatabase(':memory:');
  const skills = make('notes', 'skills');
  const goneChild = path.join(skills, 'gone');
  const goneGrandchild = path.join(goneChild, 'src');
  fill(db, [notes, skills, goneChild, goneGrandchild]);
  mergeProjectsOnce(db, ':memory:', { home });
  assert.deepStrictEqual(slugs(db), [slugifyPath(notes)]);
  assert.strictEqual(memoriesOf(db, slugifyPath(notes)).length, 4);
  assert.strictEqual(db.prepare('SELECT path FROM projects').get().path, notes);
});

test('nothing merges into home, a project with sessions stays, and other remotes are left alone', () => {
  const { home, make, notes } = fixtureHome();
  const db = openDatabase(':memory:');
  const own = make('notes', 'own');
  const folders = [home, notes, own, path.join(home, 'deleted'), 'github.com-me-Thing', 'github.com-me-Thing-web'];
  fill(db, folders, { sessions: [own] });
  const before = slugs(db);
  mergeProjectsOnce(db, ':memory:', { home });
  assert.deepStrictEqual(slugs(db), before);
  assert.strictEqual(db.prepare('SELECT path FROM projects WHERE slug=?').get(slugifyPath(own)).path, own);
});

test('merged memories are found by searching the project they moved to', async () => {
  const { home, src } = fixtureHome();
  const { server, db } = testServer(registerSearch);
  seed(db, { slug: slugifyPath(src), text: 'the zebra migration uses cursors' });
  mergeProjectsOnce(db, ':memory:', { home });
  const found = await getJson(server, `/search?projectSlug=${REMOTE_SLUG}&q=zebra`);
  assert.strictEqual(found.length, 1);
  server.close();
});

test('the database is copied before merging, and merging happens only once', () => {
  const { home, src } = fixtureHome();
  const dbPath = path.join(home, 'memory.db');
  const db = openDatabase(dbPath);
  fill(db, [src]);
  mergeProjectsOnce(db, dbPath, { home });
  const copy = new DatabaseSync(`${dbPath}.before-merge.bak`, { readOnly: true });
  assert.strictEqual(copy.prepare('SELECT slug FROM projects').get().slug, slugifyPath(src));
  assert.strictEqual(fs.statSync(`${dbPath}.before-merge.bak`).mode & 0o777, 0o600);
  copy.close();
  fill(db, [path.join(src, 'later')]);
  mergeProjectsOnce(db, dbPath, { home });
  assert.strictEqual(slugs(db).length, 2);
  db.close();
});

test('nothing is merged when the copy cannot be made', () => {
  const { home, src } = fixtureHome();
  const db = openDatabase(':memory:');
  fill(db, [src]);
  assert.throws(() => mergeProjectsOnce(db, path.join(home, 'no-such-folder', 'memory.db'), { home }));
  assert.deepStrictEqual(slugs(db), [slugifyPath(src)]);
});

test('the worker merges once it owns the port', async () => {
  const { home, src } = fixtureHome();
  const dbPath = path.join(home, 'memory.db');
  const before = openDatabase(dbPath);
  fill(before, [src]);
  before.close();
  const server = startServer(0, dbPath, null, { home });
  try {
    await new Promise((resolve) => server.once('listening', resolve));
    assert.deepStrictEqual(slugs(server._db), [REMOTE_SLUG]);
  } finally {
    server.close();
    server._db.close();
  }
});
