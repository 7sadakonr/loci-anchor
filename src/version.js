import fs from 'node:fs';

/** The plugin version, read from package.json so it is only bumped in one place for runtime code. */
export const VERSION = JSON.parse(fs.readFileSync(new URL('../package.json', import.meta.url), 'utf8')).version;
