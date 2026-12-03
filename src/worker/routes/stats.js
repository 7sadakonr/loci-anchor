const START_TIME = Date.now();
const MAX_LISTED = 5;

/** What the developer may want to act on in one project. */
function review(db, slug) {
  const projectId = db.prepare('SELECT id FROM projects WHERE slug=?').get(slug)?.id ?? null;
  const waiting = db
    .prepare(
      `SELECT n.id, n.text, n.conflicts_with AS otherId, o.text AS otherText
       FROM observations n JOIN observations o ON o.id = n.conflicts_with
       WHERE n.project_id=? AND n.superseded_by IS NULL ORDER BY n.ts DESC, n.id DESC`
    )
    .all(projectId);
  const { count } = db
    .prepare('SELECT COUNT(*) AS count FROM observations WHERE project_id=? AND superseded_by IS NOT NULL')
    .get(projectId);
  const recent = db
    .prepare(
      `SELECT id, superseded_by AS by, superseded_reason AS reason, text FROM observations
       WHERE project_id=? AND superseded_by IS NOT NULL ORDER BY ts DESC, id DESC LIMIT ?`
    )
    .all(projectId, MAX_LISTED);
  return { waiting, setAside: { count, recent } };
}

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
        ...(slug && review(db, slug)),
        ...(semantic && { semantic }),
      })
    );
  });
}
