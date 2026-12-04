import { parseCommand } from './lib/commands.js';
import { answerCommand } from './user-prompt-submit.js';
import { isMainModule } from './lib/is-main-module.js';
import { runHookCli } from './lib/run-as-cli.js';

/**
 * What hooks/register.tsx runs for a slash command: the text of a `loci …`
 * command, or `handled: false` for anything else, which is left untouched.
 */
export async function answer(input, deps = {}) {
  const command = parseCommand(input.prompt);
  if (!command) return { handled: false };
  const { reason } = await answerCommand(command, { cwd: input.cwd || process.cwd(), session_id: input.session_id }, deps);
  return { handled: true, text: reason };
}

if (isMainModule(import.meta.url)) runHookCli(answer);
