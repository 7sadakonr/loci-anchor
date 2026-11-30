const START_TIME = Date.now();

export function register(app) {
  app.get('/stats', (ctx, res) => {
    const { db } = ctx;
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
      })
    );
  });
}
