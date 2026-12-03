import { reviewState } from '../lib/review.js';

const START_TIME = Date.now();

export function register(app) {
  app.get('/stats', async (ctx, res) => {
    const { db, url, embedder } = ctx;
    const slug = url.searchParams.get('projectSlug');
    const projectId = db.prepare('SELECT id FROM projects WHERE slug=?').get(slug)?.id ?? null;
    const semantic = slug && embedder ? await embedder.status(db, projectId) : null;
    const lastCapture = db.prepare('SELECT MAX(ts) AS ts FROM raw_events').get();
    const pending = db.prepare('SELECT COUNT(*) AS c FROM raw_events WHERE compressed=0').get().c;

    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(
      JSON.stringify({
        workerUp: true,
        lastCaptureAt: lastCapture.ts || null,
        pending,
        missingKeywords: db
          .prepare("SELECT COUNT(*) AS c FROM observations WHERE keywords IS NULL OR keywords=''")
          .get().c,
        uptimeSeconds: Math.floor((Date.now() - START_TIME) / 1000),
        ...(slug && reviewState(db, projectId)),
        ...(semantic && { semantic }),
      })
    );
  });
}
