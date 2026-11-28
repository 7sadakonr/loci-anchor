#!/usr/bin/env node
// The actual worker process entry point: what ensureWorkerRunning spawns in
// production. Kept to a few lines on purpose — all real logic lives in
// server.js (and the route modules later tasks add to it).
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { startServer } from './server.js';

export const WORKER_PORT = 47475;
export const LOCI_DIR = path.join(os.homedir(), '.loci');
export const DB_PATH = path.join(LOCI_DIR, 'memory.db');

fs.mkdirSync(LOCI_DIR, { recursive: true });
startServer(WORKER_PORT, DB_PATH);
