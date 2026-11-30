export function register(app) {
  app.post('/forget', (ctx, res) => {
    const { db, body } = ctx;
    const { changes } = db.prepare('DELETE FROM observations WHERE id=?').run(body.id);
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ deleted: changes > 0 }));
  });
}
