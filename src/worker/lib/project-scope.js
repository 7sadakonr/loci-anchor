import os from 'node:os';
import path from 'node:path';
import { httpError } from './http-error.js';

/**
 * The id of the project a request is limited to, or null for a project with no
 * memory yet. Routes that reach memories by id must name one, so an id alone
 * never crosses projects.
 */
export function scopeProjectId(db, slug) {
  if (typeof slug !== 'string' || !slug) throw httpError(400, 'projectSlug is required');
  return db.prepare('SELECT id FROM projects WHERE slug=?').get(slug)?.id ?? null;
}

const text = (value) => (typeof value === 'string' && value ? value : null);

// A remote can carry a password, which has no business in the database.
const withoutSecret = (remote) => remote?.replace(/^([a-z][a-z0-9+.-]*:\/\/)[^@/]*@/i, '$1') ?? null;

/** True when `inner` is somewhere below `outer`. */
export const isBelow = (inner, outer) => inner.startsWith(outer.endsWith(path.sep) ? outer : outer + path.sep);

/** The project called `slug`, made if new, with its folder and remote filled in once known. */
export function getOrCreateProject(db, slug, { projectPath, gitRemote } = {}) {
  db.prepare('INSERT INTO projects (slug) SELECT ? WHERE NOT EXISTS (SELECT 1 FROM projects WHERE slug IS ?)').run(slug, slug);
  db.prepare('UPDATE projects SET path=COALESCE(path, ?), git_remote=COALESCE(git_remote, ?) WHERE slug IS ?').run(
    text(projectPath),
    withoutSecret(text(gitRemote)),
    slug
  );
  return db.prepare('SELECT * FROM projects WHERE slug IS ?').get(slug);
}

/**
 * The project an event belongs to. Moving into a plain subfolder in the middle
 * of a session stays in the session's project; a repository, a folder
 * elsewhere, or anything under a session started at home does not.
 */
export function eventProject(db, { projectSlug, sessionId, projectPath, gitRemote, isGit }, home = os.homedir()) {
  if (isGit === false && text(projectPath)) {
    const own = db
      .prepare('SELECT p.* FROM sessions s JOIN projects p ON p.id = s.project_id WHERE s.id=?')
      .get(sessionId);
    const aboveHome = own?.path === home || (own?.path && isBelow(home, own.path));
    if (own?.path && own.slug !== projectSlug && !aboveHome && isBelow(projectPath, own.path)) return own;
  }
  return getOrCreateProject(db, projectSlug, { projectPath, gitRemote });
}
