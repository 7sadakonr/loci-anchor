import { ACTIVE, WAITING } from '../lib/supersede.js';
import { topByScore } from '../lib/score.js';
import { bannerItems } from '../../hooks/lib/banner.js';
import { refreshTitles } from '../titles.js';
import { listPreferences, SESSIONS_TO_PROPOSE, SESSIONS_TO_PROPOSE_EXPLICIT } from '../learn.js';

const MAX_OBSERVATIONS = 50;
const INDEX_SIZE = 20;
const MAX_INSTRUCTIONS = 10;
const MAX_APPROVED = 10;
const MAX_PENDING = 5;
const MAX_RECENT_SESSIONS = 1;

export function register(app) {
  app.get('/context', (ctx, res) => {
    const { db, url } = ctx;
    const projectSlug = url.searchParams.get('projectSlug');
    const proj = db.prepare('SELECT * FROM projects WHERE slug=?').get(projectSlug);

    let observations = [];
    let instructions = [];
    let index = [];
    let recentSessions = [];
    let waiting = 0;
    if (proj) {
      waiting = db
        .prepare(`SELECT COUNT(*) AS c FROM observations WHERE project_id=? AND ${WAITING}`)
        .get(proj.id).c;
      // Standing instructions are listed on their own so they never fall out of
      // the newest-50 window.
      instructions = db
        .prepare(`SELECT * FROM observations WHERE project_id=? AND kind='instruction' AND ${ACTIVE} ORDER BY ts DESC, id DESC LIMIT ?`)
        .all(proj.id, MAX_INSTRUCTIONS);
      observations = db
        .prepare(`SELECT * FROM observations WHERE project_id=? AND kind!='instruction' AND ${ACTIVE} ORDER BY ts DESC LIMIT ?`)
        .all(proj.id, MAX_OBSERVATIONS);
      // The few the model is told about are picked from all of them, so an old
      // decision is not lost behind a busy afternoon.
      const inUse = db.prepare(`SELECT * FROM observations WHERE project_id=? AND kind!='instruction' AND ${ACTIVE}`).all(proj.id);
      index = topByScore(inUse, new Date(), INDEX_SIZE);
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
        .filter(
          (p) =>
            p.status === 'candidate' &&
            p.sessions >= (p.explicit ? SESSIONS_TO_PROPOSE_EXPLICIT : SESSIONS_TO_PROPOSE)
        )
        .slice(0, MAX_PENDING),
    };

    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ observations, index, instructions, recentSessions, preferences, waiting }));

    // Only a session opening asks, and only what its banner lists is paid for.
    if (url.searchParams.get('fillTitles') !== '1') return;
    const untitled = bannerItems(observations).filter((o) => !o.title).map((o) => o.id);
    if (untitled.length === 0) return;
    const task = refreshTitles(db, untitled, { runClaude: ctx.runClaude, logFailure: ctx.logFailure });
    // Test-only seam, as in routes/summarize.js.
    if (Array.isArray(ctx.backgroundTasks)) ctx.backgroundTasks.push(task);
  });
}
