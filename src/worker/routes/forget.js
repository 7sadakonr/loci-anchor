export function register(app) {
  app.post('/forget', (ctx, res) => {
    const { db, body } = ctx;
    db.prepare('DELETE FROM observations WHERE id=?').run(body.id);
    res.writeHead(204);
    res.end();
  });
}
