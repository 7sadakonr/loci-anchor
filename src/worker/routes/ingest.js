import { eventProject } from '../lib/project-scope.js';

export function register(app) {
  app.post('/ingest', (ctx, res) => {
    const { db, body, scheduler } = ctx;
    const { sessionId, tool, payload } = body;
    const proj = eventProject(db, body, ctx.home);
    db.prepare(
      'INSERT INTO raw_events (project_id, session_id, ts, tool_name, payload, compressed) VALUES (?, ?, ?, ?, ?, 0)'
    ).run(proj.id, sessionId, new Date().toISOString(), tool, payload);
    scheduler?.recordEvent(proj.id);
    res.writeHead(204);
    res.end();
  });
}
