// A short fingerprint of what the viewer shows for a project, so the page reads
// it again only after it changed. Use counts and captured events are left out:
// they move all the time and the page does not wait on them.
import crypto from 'node:crypto';
import { isLearningOn, listPreferences } from '../learn.js';
import { chosenModel } from './settings.js';

export function pageStamp(db, slug) {
  const projectId = db.prepare('SELECT id FROM projects WHERE slug=?').get(slug)?.id ?? null;
  const shown = [
    process.pid,
    db
      .prepare(
        `SELECT id, session_id, file, kind, status, text, importance, superseded_by, superseded_reason, conflicts_with, seen_count
         FROM observations WHERE project_id=? ORDER BY id`
      )
      .all(projectId),
    db.prepare('SELECT id, ended_at, summary FROM sessions WHERE project_id=? ORDER BY id').all(projectId),
    listPreferences(db),
    isLearningOn(db),
    chosenModel(db),
  ];
  return crypto.createHash('sha1').update(JSON.stringify(shown)).digest('base64url');
}
