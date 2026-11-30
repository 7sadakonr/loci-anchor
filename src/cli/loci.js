#!/usr/bin/env node
import { resolveProjectSlug } from '../hooks/lib/project.js';
import { isMainModule } from '../hooks/lib/is-main-module.js';

export const WORKER_PORT = 47475;

async function defaultGet(url) {
  const res = await fetch(url);
  return res.json();
}

async function defaultPost(url, body) {
  const res = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  try {
    return await res.json();
  } catch {
    return {};
  }
}

function defaultResolveSlug() {
  return resolveProjectSlug(process.cwd()).slug;
}

/**
 * The `loci` manual CLI: thin wrappers over the worker's /stats, /forget,
 * and /compress routes. Returns the printed output (and prints it) so
 * tests can assert on it without capturing stdout.
 */
export async function runCli(argv, deps = {}) {
  const get = deps.get || defaultGet;
  const post = deps.post || defaultPost;
  const resolveSlug = deps.resolveSlug || defaultResolveSlug;
  const [cmd, arg] = argv;

  let output;

  if (cmd === 'status') {
    try {
      const stats = await get(`http://127.0.0.1:${WORKER_PORT}/stats`);
      output = [
        'worker: up',
        `last capture: ${stats.lastCaptureAt || '(none yet)'}`,
        `pending: ${stats.pending}`,
      ].join('\n');
    } catch {
      output = 'worker: down (is it running? try opening a Claude Code session to start it)';
    }
  } else if (cmd === 'forget') {
    const id = Number(arg);
    const result = await post(`http://127.0.0.1:${WORKER_PORT}/forget`, { id });
    output = result?.deleted === false ? `no observation #${arg} — nothing deleted` : `forgot observation #${id}`;
  } else if (cmd === 'compress') {
    const projectSlug = resolveSlug();
    await post(`http://127.0.0.1:${WORKER_PORT}/compress`, { projectSlug });
    output = `compressed pending events for ${projectSlug}`;
  } else {
    output = 'usage: loci status | loci forget <id> | loci compress';
  }

  console.log(output);
  return output;
}

const isMain = isMainModule(import.meta.url);
if (isMain) {
  runCli(process.argv.slice(2));
}
