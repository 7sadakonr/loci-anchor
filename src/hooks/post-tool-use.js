import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { resolveProjectSlug } from './lib/project.js';
import { stripPrivate } from './lib/privacy.js';
import { ensureWorkerRunning as defaultEnsureWorkerRunning } from './lib/worker-client.js';
import { isInternalInvocation } from './lib/internal-guard.js';
import { isMainModule } from './lib/is-main-module.js';
import { runHookCli } from './lib/run-as-cli.js';

export const WORKER_PORT = 47475;
const TRUNCATE_HEAD = 2000;
const TRUNCATE_TAIL = 2000;
const LOG_PATH = path.join(os.homedir(), '.loci', 'logs', 'hooks.log');

// Tools whose calls say nothing worth remembering. Skipping them here means
// they never reach the worker, so they never cost a model call. Override the
// list with LOCI_SKIP_TOOLS (comma-separated); an empty value skips nothing.
const DEFAULT_SKIP_TOOLS = [
  'Skill', 'ToolSearch', 'AskUserQuestion', 'TodoWrite', 'TaskStop', 'TaskOutput',
  'ListMcpResourcesTool', 'SlashCommand', 'ExitPlanMode',
  'mcp__claude-in-chrome__tabs_context_mcp', 'mcp__claude-in-chrome__tabs_close_mcp',
];

function shouldSkip(tool, env = process.env) {
  const raw = env.LOCI_SKIP_TOOLS;
  const list = raw === undefined ? DEFAULT_SKIP_TOOLS : raw.split(',').map((t) => t.trim()).filter(Boolean);
  return list.includes(tool);
}

function truncate(text) {
  if (text.length <= TRUNCATE_HEAD + TRUNCATE_TAIL) return text;
  return text.slice(0, TRUNCATE_HEAD) + '…' + text.slice(text.length - TRUNCATE_TAIL);
}

/**
 * Claude Code's real PostToolUse payload carries `tool_input` (what was
 * asked for) and `tool_response` (what the tool returned); there is no
 * `tool_output` field. Build one combined string from both so compression
 * still has the file path/content Claude Code actually sends.
 */
function buildPayload(input) {
  return JSON.stringify({ toolInput: input.tool_input ?? null, toolResponse: input.tool_response ?? null });
}

function logFailure(err) {
  try {
    fs.mkdirSync(path.dirname(LOG_PATH), { recursive: true });
    fs.appendFileSync(LOG_PATH, `${new Date().toISOString()} PostToolUse: ${err && err.message ? err.message : err}\n`);
  } catch {
    // logging is best-effort; never let a logging failure surface
  }
}

async function defaultPost(url, body) {
  return fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
}

/**
 * Captures one PostToolUse event into the worker's raw_events table. Never
 * throws and never blocks the tool call on a slow or unreachable worker —
 * any failure is logged and swallowed.
 */
export async function handlePostToolUse(input, deps = {}) {
  if (isInternalInvocation(deps.env)) return;
  if (shouldSkip(input.tool_name, deps.env || process.env)) return;

  const ensureWorkerRunning = deps.ensureWorkerRunning || defaultEnsureWorkerRunning;
  const post = deps.post || defaultPost;

  try {
    const { slug } = resolveProjectSlug(input.cwd);
    const payload = truncate(stripPrivate(buildPayload(input)));

    const up = await ensureWorkerRunning(WORKER_PORT);
    if (!up) return;

    await post(`http://127.0.0.1:${WORKER_PORT}/ingest`, {
      projectSlug: slug,
      sessionId: input.session_id,
      tool: input.tool_name,
      payload,
    });
  } catch (err) {
    logFailure(err);
  }
}

const isMain = isMainModule(import.meta.url);
if (isMain) runHookCli(handlePostToolUse);
