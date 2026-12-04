#!/usr/bin/env node
// The actual worker process entry point: what ensureWorkerRunning spawns in
// production. Kept to a few lines on purpose — all real logic lives in
// server.js (and the route modules later tasks add to it).
import fs from 'node:fs';
import path from 'node:path';
import { startServer } from './server.js';
import { WORKER_PORT } from '../port.js';
import { LOCI_DIR } from '../loci-dir.js';
import * as ingestRoute from './routes/ingest.js';
import * as sessionRoute from './routes/session.js';
import * as contextRoute from './routes/context.js';
import * as summarizeRoute from './routes/summarize.js';
import * as closeRoute from './routes/close.js';
import * as searchRoute from './routes/search.js';
import * as statsRoute from './routes/stats.js';
import * as forgetRoute from './routes/forget.js';
import * as projectRoute from './routes/project.js';
import * as compressRoute from './routes/compress.js';
import * as reindexRoute from './routes/reindex.js';
import * as editRoute from './routes/edit.js';
import * as signalRoute from './routes/signal.js';
import * as prefsRoute from './routes/prefs.js';
import * as uiRoute from './routes/ui.js';
import * as settingsRoute from './routes/settings.js';
import { setModelSource } from './claude-cli.js';
import { chosenModel } from './lib/settings.js';
import * as dashboardRoute from './routes/dashboard.js';
import * as reviewRoute from './routes/review.js';
import { purgeExpired } from './learn.js';
import { createEmbedder } from './lib/embeddings.js';
import { ensureToken } from '../hooks/lib/token.js';

export const DB_PATH = path.join(LOCI_DIR, 'memory.db');

function registerRoutes(app) {
  ingestRoute.register(app);
  sessionRoute.register(app);
  contextRoute.register(app);
  summarizeRoute.register(app);
  closeRoute.register(app);
  searchRoute.register(app);
  statsRoute.register(app);
  forgetRoute.register(app);
  projectRoute.register(app);
  compressRoute.register(app);
  reindexRoute.register(app);
  editRoute.register(app);
  signalRoute.register(app);
  prefsRoute.register(app);
  uiRoute.register(app);
  settingsRoute.register(app);
  dashboardRoute.register(app);
  reviewRoute.register(app);
}

fs.mkdirSync(LOCI_DIR, { recursive: true });
try {
  fs.chmodSync(LOCI_DIR, 0o700);
} catch {
  // a file system without permissions
}
const server = startServer(WORKER_PORT, DB_PATH, registerRoutes, {
  pidFile: path.join(LOCI_DIR, 'worker.pid'),
  token: ensureToken(path.join(LOCI_DIR, 'token')),
  embedder: createEmbedder(),
});
purgeExpired(server._db);
setModelSource(() => chosenModel(server._db));
// Another worker already owns the port: nothing for this one to do.
server.on('error', (err) => {
  if (err.code !== 'EADDRINUSE') console.error(err);
  process.exit(1);
});
