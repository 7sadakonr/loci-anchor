import { execFile as nodeExecFile } from 'node:child_process';

// A hung `claude -p` must never hang the thing calling it forever — see the
// final-review finding that Stop/SessionEnd blocked on this with no cap.
const TIMEOUT_MS = 30_000;
const MAX_BUFFER = 10 * 1024 * 1024;

/**
 * Thin wrapper around `claude -p`, shared by compress.js and summarize.js.
 * The prompt is written to the child's stdin rather than passed as an
 * argv element — passing a large prompt as an argument hits the OS's
 * ARG_MAX and fails with E2BIG once a compression batch gets big (see the
 * final-review finding); stdin has no such practical limit.
 */
export function runClaude(prompt, deps = {}) {
  const execFile = deps.execFile || nodeExecFile;

  return new Promise((resolve, reject) => {
    const child = execFile(
      'claude',
      ['-p'],
      { timeout: TIMEOUT_MS, maxBuffer: MAX_BUFFER },
      (err, stdout) => {
        if (err) {
          reject(err);
          return;
        }
        resolve(stdout);
      }
    );
    child.stdin.write(prompt);
    child.stdin.end();
  });
}
