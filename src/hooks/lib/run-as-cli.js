/**
 * Thin runner shared by every hook's CLI entry point: reads the hook-event
 * JSON Claude Code feeds on stdin, calls `handler(input)`, and — only when
 * the handler returns something — writes that as JSON to stdout (some
 * hooks, like PostToolUse/Stop, intentionally return nothing).
 */
export async function runHookCli(handler, deps = {}) {
  const stdin = deps.stdin || process.stdin;
  const stdout = deps.stdout || process.stdout;

  let raw = '';
  for await (const chunk of stdin) raw += chunk;

  let input = {};
  try {
    input = raw.trim() ? JSON.parse(raw) : {};
  } catch {
    input = {};
  }

  const result = await handler(input);
  if (result !== undefined) {
    stdout.write(JSON.stringify(result));
  }
}
