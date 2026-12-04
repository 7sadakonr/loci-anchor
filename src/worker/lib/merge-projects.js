import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { resolveProjectSlug, slugifyPath } from '../../hooks/lib/project.js';
import { copyDatabase } from '../db.js';
import { getOrCreateProject, isBelow } from './project-scope.js';

// Until 0.16.0 every folder a session worked in became a project of its own, and
// the folder itself was never stored. This puts those projects back together,
// once: first where the folder still shows which repository it is in, then, for
// folders that never had a session, into the nearest project above them.

const DONE_KEY = 'projects_merged';
const MAX_DEPTH = 40;

const isFolder = (dir) => {
  try {
    return fs.statSync(dir).isDirectory();
  } catch {
    return false;
  }
};

/** Every folder whose name-for-a-project is `slug`. */
function foldersFor(slug, dir = path.parse(process.cwd()).root, depth = 0, found = []) {
  let names;
  try {
    names = fs.readdirSync(dir);
  } catch {
    return found;
  }
  for (const name of names) {
    const child = path.join(dir, name);
    const childSlug = slugifyPath(child);
    const match = childSlug === slug;
    const onTheWay = depth < MAX_DEPTH && slug.startsWith(`${childSlug}-`);
    if (!(match || onTheWay) || !isFolder(child)) continue;
    if (match) found.push(child);
    if (onTheWay) foldersFor(slug, child, depth + 1, found);
  }
  return found;
}

/** The folder a project is named after, or null if it is gone or two folders share the name. */
function folderOf(project) {
  if (project.path && slugifyPath(project.path) === project.slug) return isFolder(project.path) ? project.path : null;
  const found = foldersFor(project.slug);
  return found.length === 1 ? found[0] : null;
}

const longest = (items, size) => items.reduce((best, item) => (!best || size(item) > size(best) ? item : best), null);

/** Which projects move into which: `{ moves: Map(slug -> {slug, projectPath, gitRemote}), folders }`. */
function plan(db, home) {
  const projects = db.prepare('SELECT id, slug, path, git_remote FROM projects WHERE slug IS NOT NULL').all();
  const sessionsOf = db.prepare('SELECT COUNT(*) AS c FROM sessions WHERE project_id=?');
  const homeSlug = slugifyPath(home);
  const atOrAboveHome = (dir) => dir === home || isBelow(home, dir);
  const underHome = (slug) => slug.startsWith(`${homeSlug}-`);

  const named = projects.filter((p) => !p.git_remote);
  const folders = new Map(); // slug -> folder
  for (const p of named) {
    const dir = folderOf(p);
    if (dir) folders.set(p.slug, dir);
  }

  const moves = new Map();
  for (const p of named) {
    const dir = folders.get(p.slug);
    const now = dir && resolveProjectSlug(dir, { home });
    if (now?.isGit && now.slug !== p.slug && !atOrAboveHome(now.path)) {
      moves.set(p.slug, { slug: now.slug, projectPath: now.path, gitRemote: now.gitRemote });
      continue;
    }
    // From here on it is a guess, so only for a folder no session ever started in.
    if (now?.isGit && now.path === dir) continue;
    if (sessionsOf.get(p.id).c > 0) continue;
    let parent = null;
    if (dir) {
      const above = [...folders].filter(([, other]) => isBelow(dir, other) && !atOrAboveHome(other));
      parent = longest(above, ([, other]) => other.length)?.[0] ?? null;
    } else if (underHome(p.slug)) {
      const above = named.filter((o) => underHome(o.slug) && p.slug.startsWith(`${o.slug}-`));
      parent = longest(above, (o) => o.slug.length)?.slug ?? null;
    }
    if (parent) moves.set(p.slug, { slug: parent });
  }

  // A project can move into one that is moving too.
  for (const [from, first] of moves) {
    let to = first;
    const seen = new Set([from]);
    while (moves.has(to.slug) && !seen.has(to.slug)) {
      seen.add(to.slug);
      to = moves.get(to.slug);
    }
    moves.set(from, to);
  }
  return { moves, folders };
}

function apply(db, { moves, folders }) {
  db.exec('BEGIN IMMEDIATE');
  try {
    for (const [slug, dir] of folders) {
      db.prepare('UPDATE projects SET path=COALESCE(path, ?) WHERE slug=?').run(dir, slug);
    }
    for (const [from, to] of moves) {
      if (from === to.slug) continue;
      const source = db.prepare('SELECT id FROM projects WHERE slug=?').get(from);
      const target = getOrCreateProject(db, to.slug, to);
      for (const table of ['observations', 'raw_events', 'sessions']) {
        db.prepare(`UPDATE ${table} SET project_id=? WHERE project_id=?`).run(target.id, source.id);
      }
      db.prepare('DELETE FROM projects WHERE id=?').run(source.id);
    }
    db.prepare('INSERT OR REPLACE INTO meta (key, value) VALUES (?, ?)').run(DONE_KEY, new Date().toISOString());
    db.exec('COMMIT');
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }
}

/**
 * Merges the projects of one database, once. A copy of the database is made
 * first, next to it; without one nothing is changed. Returns the moves made as
 * `[from, to]` slugs.
 */
export function mergeProjectsOnce(db, dbPath, { home = os.homedir() } = {}) {
  if (db.prepare('SELECT 1 FROM meta WHERE key=?').get(DONE_KEY)) return [];
  const found = plan(db, home);
  if (found.moves.size > 0 && dbPath !== ':memory:') {
    const copy = `${dbPath}.before-merge.bak`;
    copyDatabase(db, fs.existsSync(copy) ? `${dbPath}.before-merge.${Date.now()}.bak` : copy);
  }
  apply(db, found);
  return [...found.moves].map(([from, to]) => [from, to.slug]);
}
