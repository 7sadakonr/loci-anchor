import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';

function slugifyGitUrl(url) {
  let s = url.replace(/^[a-zA-Z][a-zA-Z0-9+.-]*:\/\//, ''); // strip scheme, e.g. https://
  s = s.replace(/^[^@/]+@/, ''); // strip user@ (e.g. git@)
  s = s.replace(/\.git$/, '');
  s = s.replace(/[:/]+/g, '-');
  s = s.replace(/^-+|-+$/g, '');
  return s;
}

export function slugifyPath(absPath) {
  let s = absPath.replace(/[/\\]+/g, '-');
  s = s.replace(/[^a-zA-Z0-9._-]/g, '-');
  s = s.replace(/^-+|-+$/g, '');
  return s || 'root';
}

function getGitRemote(cwd) {
  try {
    // `git config --get remote.origin.url` reads the literal configured
    // value. `git remote get-url` is deliberately avoided here: it applies
    // any local `url.<base>.insteadOf` rewrite rules (e.g. a machine or
    // sandbox proxy rewriting `git@github.com:` to `https://github.com/`),
    // which would make the derived slug depend on local git config instead
    // of the project's actual identity.
    const out = execFileSync('git', ['-C', cwd, 'config', '--get', 'remote.origin.url'], {
      stdio: ['ignore', 'pipe', 'ignore'],
    });
    const remote = out.toString().trim();
    return remote.length > 0 ? remote : null;
  } catch {
    return null;
  }
}

/** The root of the working tree `cwd` is in, or null outside git. */
function getGitRoot(cwd) {
  try {
    // --show-cdup rather than --show-toplevel: it keeps the path as the person
    // reached it, symlinks and all, so an existing project keeps its slug.
    const up = execFileSync('git', ['-C', cwd, 'rev-parse', '--show-cdup'], { stdio: ['ignore', 'pipe', 'ignore'] });
    return path.resolve(cwd, up.toString().trim());
  } catch {
    return null;
  }
}

function sameFolder(a, b) {
  const real = (dir) => {
    try {
      return fs.realpathSync(dir);
    } catch {
      return path.resolve(dir);
    }
  };
  return real(a) === real(b);
}

/**
 * Which project `cwd` belongs to: the repository's remote when it has one,
 * else the repository's root folder, else the folder itself. A home folder that
 * is itself in git does not count as the root of everything under it.
 */
export function resolveProjectSlug(cwd, { home = os.homedir() } = {}) {
  const here = path.resolve(cwd);
  const gitRemote = getGitRemote(here);
  const root = getGitRoot(here);
  const isGit = root !== null;
  if (gitRemote) return { slug: slugifyGitUrl(gitRemote), path: root ?? here, gitRemote, isGit };
  const folder = root && !sameFolder(root, home) ? root : here;
  return { slug: slugifyPath(folder), path: folder, gitRemote, isGit };
}

/** The fields that tell the worker which project an event is from. */
export function projectFields(cwd) {
  const { slug, path: projectPath, gitRemote, isGit } = resolveProjectSlug(cwd);
  return { projectSlug: slug, projectPath, gitRemote, isGit };
}
