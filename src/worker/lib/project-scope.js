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
