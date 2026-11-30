import { compressProject } from '../compress.js';

export function register(app) {
  app.post('/compress', async (ctx, res) => {
    const { db, body } = ctx;
    const runClaude = ctx.runClaude;
    const proj = db.prepare('SELECT * FROM projects WHERE slug=?').get(body.projectSlug);

    // The chat command can't wait for claude, so it asks for background work.
    if (body.background) {
      res.writeHead(202, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ accepted: true }));
      const task = proj ? compressProject(db, proj.id, { runClaude }) : Promise.resolve();
      if (Array.isArray(ctx.backgroundTasks)) ctx.backgroundTasks.push(task);
      return;
    }

    let compressed = 0;
    if (proj) {
      compressed = await compressProject(db, proj.id, { runClaude });
    }

    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ compressed }));
  });
}
