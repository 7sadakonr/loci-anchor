import os from 'node:os';
import path from 'node:path';

/** Where the worker keeps its database, token and logs. LOCI_DIR moves them, for trying a copy. */
export const LOCI_DIR = process.env.LOCI_DIR || path.join(os.homedir(), '.loci');
export const LOG_PATH = path.join(LOCI_DIR, 'logs', 'worker.log');
