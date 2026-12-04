import { execFileSync } from 'node:child_process';

const REPO = '7sadakonr/loci-anchor';
const ONE_STEP = [['plugin', 'install', 'loci-anchor', '--marketplace', REPO]];
// For Claude Code versions without --marketplace.
const TWO_STEPS = [
  ['plugin', 'marketplace', 'add', REPO],
  ['plugin', 'install', 'loci-anchor@loci-anchor'],
];

const NOTICE = `Installing Loci Anchor as a Claude Code plugin.
It uses your Claude quota, and stores tool input/output and what you type in ~/.loci.
Details: https://github.com/${REPO}#before-you-install
`;

function runClaude(args) {
  execFileSync('claude', args, { stdio: 'inherit' });
}

/** `npx --allow-git=root github:7sadakonr/loci-anchor install`: has Claude Code install the whole plugin. */
export function runInstall({ run = runClaude, log = console.log } = {}) {
  log(NOTICE);
  for (const commands of [ONE_STEP, TWO_STEPS]) {
    try {
      commands.forEach((args) => run(args));
      log('\nInstalled. Start a new Claude Code session.');
      return true;
    } catch (error) {
      if (error.code === 'ENOENT') {
        log('The claude command was not found. Install Claude Code, then run this again.');
        return false;
      }
    }
  }
  const byHand = TWO_STEPS.map((args) => `  claude ${args.join(' ')}`).join('\n');
  log(`\nCould not install. Run these yourself to see why:\n${byHand}`);
  return false;
}
