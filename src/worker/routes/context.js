import { listPreferences, SESSIONS_TO_PROPOSE } from '../learn.js';

const MAX_OBSERVATIONS = 50;
const MAX_APPROVED = 10;
const MAX_PENDING = 5;
const MAX_RECENT_SESSIONS = 5;

export function register(app) {
  app.get('/context', (ctx, res) => {
    const { db, url } = ctx;
    const projectSlug = url.searchParams.get('projectSlug');
    const proj = db.prepare('SELECT * FROM projects WHERE slug=?').get(projectSlug);

    let observations = [];
    let recentSessions = [];
    if (proj) {
      observations = db
        .prepare('SELECT * FROM observations WHERE project_id=? ORDER BY ts DESC LIMIT ?')
        .all(proj.id, MAX_OBSERVATIONS);
      // sessions.summary is written by /session/summarize on every Stop;
      // surfacing it here is the only place it's ever read back, so a
      // returning session actually sees what happened last time instead of
      // just a raw observation list.
      recentSessions = db
        .prepare(
          `SELECT id, started_at, ended_at, summary FROM sessions
           WHERE project_id=? AND summary IS NOT NULL AND summary != ''
           ORDER BY ended_at DESC LIMIT ?`
        )
        .all(proj.id, MAX_RECENT_SESSIONS);
    }

    // Habits belong to the person, not to a project.
    const all = listPreferences(db);
    const preferences = {
      approved: all.filter((p) => p.status === 'approved').slice(0, MAX_APPROVED),
      pending: all
        .filter((p) => p.status === 'candidate' && p.sessions >= SESSIONS_TO_PROPOSE)
        .slice(0, MAX_PENDING),
    };

    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ observations, recentSessions, preferences }));
  });
}
