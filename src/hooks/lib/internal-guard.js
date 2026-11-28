// Set on the environment of every `claude -p` child Loci spawns (see
// claude-cli.js). Without this, a headless `claude -p` session run by
// Loci's own compression/summarization would itself be a full Claude Code
// session with this same plugin installed — its SessionStart/Stop hooks
// would fire, open a session, and trigger another compress/summarize call,
// which spawns another `claude -p`, and so on indefinitely. Found as a
// real risk (quota burn, runaway recursion) in final review.
export const LOCI_INTERNAL_ENV_VAR = 'LOCI_INTERNAL';

export function isInternalInvocation(env = process.env) {
  return env[LOCI_INTERNAL_ENV_VAR] === '1';
}
