import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { resolveProjectSlug } from './lib/project.js';
import { renderBanner } from './lib/banner.js';
import { ensureWorkerRunning as defaultEnsureWorkerRunning } from './lib/worker-client.js';
import { installRulesFile as defaultInstallRulesFile } from './lib/install-rules-file.js';
import { postSignal, SIGNAL_URL } from './lib/send-signal.js';
import { isInternalInvocation } from './lib/internal-guard.js';
import { isMainModule } from './lib/is-main-module.js';
import { runHookCli } from './lib/run-as-cli.js';
import { tokenHeaders } from './lib/token.js';
import { WORKER_PORT } from '../port.js';

const LOG_PATH = path.join(os.homedir(), '.loci', 'logs', 'hooks.log');

function logFailure(err) {
  try {
    fs.mkdirSync(path.dirname(LOG_PATH), { recursive: true });
    fs.appendFileSync(LOG_PATH, `${new Date().toISOString()} SessionStart: ${err && err.message ? err.message : err}\n`);
  } catch {
    // logging is best-effort
  }
}

async function defaultGet(url) {
  const res = await fetch(url, { headers: tokenHeaders() });
  if (!res.ok) throw new Error(`worker answered ${res.status}`);
  return res.json();
}

/**
 * Builds the grouped banner (systemMessage, shown to the user) plus the
 * fuller additionalContext (fed to the model). After a compaction only the
 * model's context is sent: the box would interrupt work already under way,
 * while the standing instructions still have to be given again.
 * Degrades silently — empty context, no systemMessage — if the worker
 * can't be reached, per the Review Focus requirement that SessionStart
 * never breaks the session.
 */
export async function handleSessionStart(input, deps = {}) {
  if (isInternalInvocation(deps.env)) {
    return { hookSpecificOutput: { hookEventName: 'SessionStart', additionalContext: '' } };
  }

  const ensureWorkerRunning = deps.ensureWorkerRunning || defaultEnsureWorkerRunning;
  const get = deps.get || defaultGet;
  const installRulesFile = deps.installRulesFile || defaultInstallRulesFile;

  installRulesFile();

  try {
    const { slug } = resolveProjectSlug(input.cwd);
    const up = await ensureWorkerRunning(WORKER_PORT);
    if (!up) {
      return { hookSpecificOutput: { hookEventName: 'SessionStart', additionalContext: '' } };
    }

    if (input.model) {
      // A missed signal must not cost the person their banner.
      await Promise.resolve()
        .then(() =>
          (deps.post || postSignal)(SIGNAL_URL, {
            sessionId: input.session_id,
            kind: 'session_start',
            model: input.model,
          })
        )
        .catch(logFailure);
    }

    const { observations, index, instructions, recentSessions, preferences, waiting } = await get(
      `http://127.0.0.1:${WORKER_PORT}/context?projectSlug=${encodeURIComponent(slug)}` +
        // Missing headlines are written for next time; a compaction shows no banner.
        (input.source === 'compact' ? '' : '&fillTitles=1')
    );
    const { systemMessage, additionalContext } = renderBanner(observations || [], {
      recentSessions,
      preferences,
      instructions,
      index,
      waiting,
      projectName: path.basename(path.resolve(input.cwd)),
    });

    return {
      hookSpecificOutput: { hookEventName: 'SessionStart', additionalContext },
      ...(input.source === 'compact' ? {} : { systemMessage }),
    };
  } catch (err) {
    logFailure(err);
    return { hookSpecificOutput: { hookEventName: 'SessionStart', additionalContext: '' } };
  }
}

const isMain = isMainModule(import.meta.url);
if (isMain) runHookCli(handleSessionStart);
