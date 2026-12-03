import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { resolveProjectSlug } from './lib/project.js';
import { stripPrivate } from './lib/privacy.js';
import { ensureWorkerRunning as defaultEnsureWorkerRunning } from './lib/worker-client.js';
import { isInternalInvocation } from './lib/internal-guard.js';
import { isMainModule } from './lib/is-main-module.js';
import { runHookCli } from './lib/run-as-cli.js';
import { tokenHeaders } from './lib/token.js';
import { WORKER_PORT } from '../port.js';

const TRUNCATE_HEAD = 1200;
const TRUNCATE_TAIL = 600;
// For tools that only look, what was asked says most; the result is a long copy
// of something that can be read again.
const LOOKUP_RESPONSE_CHARS = 300;
const LOOKUP_TOOLS = ['Read', 'Grep', 'Glob', 'WebFetch', 'WebSearch', 'mcp__claude-in-chrome__browser_batch'];
// Loci's own tools return memories: capturing them would save the same notes again.
const OWN_TOOL = /^mcp__(plugin_loci-anchor_)?loci__/;
const LOG_PATH = path.join(os.homedir(), '.loci', 'logs', 'hooks.log');

// Tools whose calls say nothing worth remembering. Skipping them here means
// they never reach the worker, so they never cost a model call. Override the
// list with LOCI_SKIP_TOOLS (comma-separated); an empty value skips nothing.
const DEFAULT_SKIP_TOOLS = [
  'Skill', 'ToolSearch', 'AskUserQuestion', 'TodoWrite', 'TaskStop', 'TaskOutput',
  'ListMcpResourcesTool', 'SlashCommand', 'ExitPlanMode',
  'mcp__claude-in-chrome__tabs_context_mcp', 'mcp__claude-in-chrome__tabs_close_mcp',
  'mcp__claude-in-chrome__computer', 'mcp__claude-in-chrome__navigate', 'mcp__visualize__read_me',
];

function shouldSkip(tool, env = process.env) {
  if (OWN_TOOL.test(tool)) return true;
  const raw = env.LOCI_SKIP_TOOLS;
  const list = raw === undefined ? DEFAULT_SKIP_TOOLS : raw.split(',').map((t) => t.trim()).filter(Boolean);
  return list.includes(tool);
}

function truncate(text) {
  if (text.length <= TRUNCATE_HEAD + TRUNCATE_TAIL) return text;
  return text.slice(0, TRUNCATE_HEAD) + '…' + text.slice(text.length - TRUNCATE_TAIL);
}

// Screenshots and other binary data arrive as one long base64 run, which says
// nothing a memory could use but costs tokens to compress.
const BASE64_RUN = /[A-Za-z0-9+/]{500,}={0,2}/g;

/** Edit and Write also return whole copies of the file; the input already says what changed. */
function withoutFileCopies(tool, response) {
  if (!['Edit', 'MultiEdit', 'Write'].includes(tool) || !response || typeof response !== 'object') return response;
  const { originalFile, structuredPatch, ...rest } = response;
  if (tool === 'Write') delete rest.content;
  return rest;
}

/**
 * Claude Code's real PostToolUse payload carries `tool_input` (what was
 * asked for) and `tool_response` (what the tool returned); there is no
 * `tool_output` field. Build one combined string from both so compression
 * still has the file path/content Claude Code actually sends.
 */
function buildPayload(input) {
  let response = withoutFileCopies(input.tool_name, input.tool_response ?? null);
  if (LOOKUP_TOOLS.includes(input.tool_name)) {
    const text = JSON.stringify(response).replace(BASE64_RUN, '[binary]');
    if (text.length > LOOKUP_RESPONSE_CHARS) response = `${text.slice(0, LOOKUP_RESPONSE_CHARS)}…`;
  }
  const payload = JSON.stringify({ toolInput: input.tool_input ?? null, toolResponse: response });
  return payload.replace(BASE64_RUN, '[binary]');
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
    headers: { 'Content-Type': 'application/json', ...tokenHeaders() },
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
