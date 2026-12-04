// The viewer's whole-project views. Like every /api route they need the token,
// and each is limited to the project it names.
import { scopeProjectId } from '../lib/project-scope.js';
import { httpError } from '../lib/http-error.js';
import { reviewState } from '../lib/review.js';
import { overview, timeline } from '../lib/dashboard.js';
import { buildGraph, layout } from '../lib/graph.js';
import { pageStamp } from '../lib/page-stamp.js';
import { createTitleReader } from '../lib/session-title.js';
import { sendJson } from './ui.js';

const DEFAULT_SESSIONS = 20;
const MAX_SESSIONS = 500;
const MAX_OFFSET = 840; // minutes; no clock is further from UTC than 14 hours
const CANVAS = { width: 1000, height: 700 };

const memoriesOf = (db, projectId) =>
  db
    .prepare(
      `SELECT id, session_id, ts, file, kind, status, text, importance,
         superseded_by, superseded_reason, conflicts_with, seen_count, use_count
       FROM observations WHERE project_id=?`
    )
    .all(projectId);

const sessionsOf = (db, projectId) =>
  db.prepare('SELECT id, started_at, ended_at, summary FROM sessions WHERE project_id=?').all(projectId);

function offsetOf(url) {
  const offset = Number(url.searchParams.get('tz') ?? 0);
  if (!Number.isInteger(offset) || Math.abs(offset) > MAX_OFFSET) throw httpError(400, 'tz must be minutes east of UTC');
  return offset;
}

export function register(app) {
  const route = (path, answer) =>
    app.get(path, (ctx, res) => {
      const { db, url } = ctx;
      const projectId = scopeProjectId(db, url.searchParams.get('projectSlug'));
      const now = new Date((ctx.now ?? Date.now)());
      sendJson(res, answer({ db, url, projectId, now }));
    });

  const ownTitles = createTitleReader();
  // Asked every few seconds by an open page: has anything changed, and what is the session called now?
  app.get('/api/pulse', ({ db, url, readTitle = ownTitles }, res) => {
    const waiting = db.prepare("SELECT id, first_seen FROM preferences WHERE status NOT IN ('approved', 'rejected')").all();
    sendJson(res, {
      stamp: pageStamp(db, url.searchParams.get('projectSlug')),
      title: readTitle(url.searchParams.get('session')),
      habitsWaiting: waiting.length,
      // A count alone misses a new one arriving as an old one is decided. The time it was
      // first seen marks it: SQLite hands the id of a deleted last row to the next one.
      newestHabit: Math.max(0, ...waiting.map((p) => Date.parse(p.first_seen) || p.id)),
    });
  });

  route('/api/overview', ({ db, url, projectId, now }) => ({
    ...overview(memoriesOf(db, projectId), { now, offset: offsetOf(url) }),
    ...reviewState(db, projectId),
  }));

  route('/api/timeline', ({ db, url, projectId, now }) => {
    const asked = Number(url.searchParams.get('limit')) || DEFAULT_SESSIONS;
    const limit = Math.min(Math.max(Math.floor(asked), 1), MAX_SESSIONS);
    return timeline(memoriesOf(db, projectId), sessionsOf(db, projectId), { now, limit });
  });

  route('/api/graph', ({ db, projectId, now }) => {
    const graph = buildGraph(memoriesOf(db, projectId), { now });
    return { ...graph, nodes: layout(graph.nodes, graph.edges, CANVAS), ...CANVAS };
  });
}
