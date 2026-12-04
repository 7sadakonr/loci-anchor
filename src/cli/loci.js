#!/usr/bin/env node
import { resolveProjectSlug, projectFields } from '../hooks/lib/project.js';
import { runInstall } from './install.js';
import { isMainModule } from '../hooks/lib/is-main-module.js';
import { parseCommand, runCommand, getJson, postJson, openInBrowser, HELP } from '../hooks/lib/commands.js';

function defaultResolveSlug() {
  return resolveProjectSlug(process.cwd()).slug;
}

/**
 * The `loci` command line: the same commands as in chat (see
 * hooks/lib/commands.js). Returns the printed output (and prints it) so
 * tests can assert on it without capturing stdout.
 */
export async function runCli(argv, deps = {}) {
  // Terminal only: in chat the plugin is already installed.
  if (argv[0] === 'install') {
    if (!runInstall(deps)) process.exitCode = 1;
    return;
  }

  const command = parseCommand(['loci', ...argv].join(' '));
  const output = command
    ? await runCommand(command, {
        get: deps.get || getJson,
        post: deps.post || postJson,
        open: deps.open || openInBrowser,
        projectSlug: deps.resolveSlug || defaultResolveSlug,
        project: () => projectFields(process.cwd()),
      })
    : HELP;

  console.log(output);
  return output;
}

const isMain = isMainModule(import.meta.url);
if (isMain) {
  runCli(process.argv.slice(2));
}
