import { execFile as nodeExecFile } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { LOCI_INTERNAL_ENV_VAR } from '../hooks/lib/internal-guard.js';
import { childEnv } from './lib/child-env.js';
import { LOG_PATH } from '../loci-dir.js';

// A hung `claude -p` must never hang the thing calling it forever — see the
// final-review finding that Stop/SessionEnd blocked on this with no cap.
const TIMEOUT_MS = 90_000;
const MAX_BUFFER = 10 * 1024 * 1024;
const DEFAULT_MODEL = 'haiku';
const SYSTEM_PROMPT =
  'You are a text-processing step. Follow the instructions in the message and reply with only what it asks for.';

// Where the model chosen on the web page is read from; the worker connects it.
let modelSource = null;
export function setModelSource(source) {
  modelSource = source;
}

// The warn functions already told about an old CLI: once per worker is enough.
const warned = new WeakSet();

function defaultWarn(message) {
  try {
    fs.mkdirSync(path.dirname(LOG_PATH), { recursive: true });
    fs.appendFileSync(LOG_PATH, `${new Date().toISOString()} claude: ${message}\n`);
  } catch {
    // logging is best-effort
  }
}

function warnOldCli(warn, stderr) {
  if (warned.has(warn)) return;
  warned.add(warn);
  warn(
    `${stderr.trim().split('\n')[0]} - background calls now run with tools and plugins loaded ` +
      'and cost far more tokens. Update Claude Code.'
  );
}

// These calls only turn text into text. Without these flags each one also loads
// the default system prompt, tools, MCP servers, plugins and skills, which cost
// far more tokens than the text itself. Not --bare: it cannot use a login.
function slimArgs(env) {
  return [
    '-p',
    '--safe-mode',
    '--tools', '',
    '--strict-mcp-config',
    '--disable-slash-commands',
    '--no-session-persistence',
    '--model', env.LOCI_MODEL || modelSource?.() || DEFAULT_MODEL,
    '--system-prompt', SYSTEM_PROMPT,
  ];
}

const MAX_REASON_CHARS = 300;

// Node's own message is the whole command line. Why it failed is in what claude
// printed: on stderr, or on stdout for API and usage-limit errors.
function explain(err, stdout, stderr) {
  const cause = err.killed ? 'timed out' : err.code;
  const printed = String(stderr || '').trim() || String(stdout || '').trim();
  const reason = printed || (err.killed || err.message.startsWith('Command failed') ? '' : err.message);
  const line = reason.replace(/\s+/g, ' ').slice(0, MAX_REASON_CHARS);
  return `claude -p failed${cause ? ` (${cause})` : ''}${line ? `: ${line}` : ''}`;
}

function call(execFile, args, env, prompt) {
  return new Promise((resolve, reject) => {
    const child = execFile(
      'claude',
      args,
      {
        timeout: TIMEOUT_MS,
        maxBuffer: MAX_BUFFER,
        // Lets every Loci hook recognize (and no-op for) a session started
        // by this very child, instead of recursively compressing/summarizing
        // forever — see internal-guard.js.
        env: { ...childEnv(env), [LOCI_INTERNAL_ENV_VAR]: '1' },
      },
      (err, stdout, stderr) => {
        if (err) {
          reject(Object.assign(err, { message: explain(err, stdout, stderr), stderr }));
          return;
        }
        resolve(stdout);
      }
    );
    // A child that exits without reading (an old CLI rejecting a flag) breaks
    // the pipe. The callback above already reports that failure; unheard, this
    // event would take the whole worker down.
    child.stdin.on('error', () => {});
    child.stdin.write(prompt);
    child.stdin.end();
  });
}

/**
 * Thin wrapper around `claude -p`, shared by every model call the worker makes.
 * The prompt is written to the child's stdin rather than passed as an
 * argv element — passing a large prompt as an argument hits the OS's
 * ARG_MAX and fails with E2BIG once a compression batch gets big (see the
 * final-review finding); stdin has no such practical limit. A CLI too old
 * for one of the new flags gets `claude -p` without them.
 */
export async function runClaude(prompt, deps = {}) {
  const execFile = deps.execFile || nodeExecFile;
  const env = deps.env || process.env;
  const warn = deps.warn || defaultWarn;

  try {
    return await call(execFile, slimArgs(env), env, prompt);
  } catch (err) {
    if (!/unknown option/i.test(err.stderr || '')) throw err;
    warnOldCli(warn, err.stderr);
    // Learning prompts hold what the person typed: still save no session.
    return call(execFile, ['-p', '--no-session-persistence'], env, prompt);
  }
}
