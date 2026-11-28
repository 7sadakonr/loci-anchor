import fs from 'node:fs';
import { fileURLToPath } from 'node:url';

/**
 * Reliable replacement for the naive
 * `import.meta.url === \`file://${process.argv[1]}\`` check, which fails
 * whenever the plugin is installed under a symlinked directory or a path
 * containing a space (both common on a real machine) — found in final
 * review. Resolves both sides to their real, canonical path before
 * comparing.
 */
export function isMainModule(moduleUrl, argv = process.argv) {
  const invoked = argv[1];
  if (!invoked) return false;

  try {
    const modulePath = fileURLToPath(moduleUrl);
    return fs.realpathSync(modulePath) === fs.realpathSync(invoked);
  } catch {
    return false;
  }
}
