import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { fileURLToPath } from 'node:url';

export const DEFAULT_RULES_SOURCE = fileURLToPath(
  new URL('../../../skills/loci/RULES-AND-TOOLS.md', import.meta.url)
);
export const DEFAULT_RULES_DEST = path.join(os.homedir(), '.loci', 'RULES-AND-TOOLS.md');

/**
 * Keeps ~/.loci/RULES-AND-TOOLS.md (what the SessionStart banner's
 * "Access Loci Rules + Tools:" pointer line names) in sync with the copy
 * shipped inside the plugin. Cheap and synchronous — this runs once per
 * SessionStart on a small text file — and never throws: a missing or
 * unreadable source should never break the banner it merely annotates.
 */
export function installRulesFile(source = DEFAULT_RULES_SOURCE, dest = DEFAULT_RULES_DEST) {
  try {
    const content = fs.readFileSync(source, 'utf8');
    if (fs.existsSync(dest) && fs.readFileSync(dest, 'utf8') === content) return;
    fs.mkdirSync(path.dirname(dest), { recursive: true });
    fs.writeFileSync(dest, content);
  } catch {
    // Best-effort: never let this break SessionStart.
  }
}
