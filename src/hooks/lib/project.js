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

function slugifyPath(absPath) {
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

export function resolveProjectSlug(cwd) {
  const resolvedPath = path.resolve(cwd);
  const gitRemote = getGitRemote(resolvedPath);
  const slug = gitRemote ? slugifyGitUrl(gitRemote) : slugifyPath(resolvedPath);
  return { slug, path: resolvedPath, gitRemote };
}
