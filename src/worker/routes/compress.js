import { compressProject } from '../compress.js';

export function register(app) {
  app.post('/compress', async (ctx, res) => {
    const { db, body } = ctx;
    const runClaude = ctx.runClaude;
    const proj = db.prepare('SELECT * FROM projects WHERE slug=?').get(body.projectSlug);

    let compressed = 0;
    if (proj) {
      compressed = await compressProject(db, proj.id, { runClaude });
    }

    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ compressed }));
  });
}
