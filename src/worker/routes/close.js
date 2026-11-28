export function register(app) {
  app.post('/session/close', (ctx, res) => {
    const { db, body } = ctx;
    const { sessionId } = body;
    const existing = db.prepare('SELECT id FROM sessions WHERE id=?').get(sessionId);
    if (existing) {
      db.prepare('UPDATE sessions SET ended_at=? WHERE id=?').run(new Date().toISOString(), sessionId);
    }
    res.writeHead(204);
    res.end();
  });
}
