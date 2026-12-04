import test from 'node:test';
import assert from 'node:assert/strict';
import { testServer, postJson } from '../../helpers/test-server.js';
import { register as registerIngest } from '../../../src/worker/routes/ingest.js';
import { register as registerSession } from '../../../src/worker/routes/session.js';

test('POST /ingest creates the project row if missing and inserts a raw_events row', async () => {
  const { server, db } = testServer(registerIngest);
  const res = await postJson(server, '/ingest', { projectSlug: 'demo', sessionId: 's1', tool: 'Edit', payload: 'hello' });
  assert.strictEqual(res.status, 204);
  const proj = db.prepare('SELECT * FROM projects WHERE slug=?').get('demo');
  assert.ok(proj);
  const row = db.prepare('SELECT * FROM raw_events WHERE project_id=?').get(proj.id);
  assert.strictEqual(row.tool_name, 'Edit');
  assert.strictEqual(row.compressed, 0);
  server.close();
});

const HOME = '/Users/someone';

async function ingestFrom({ sessionPath, ...event }) {
  const { server, db } = testServer(registerIngest, registerSession, { home: HOME });
  await postJson(server, '/session/open', {
    projectSlug: 'parent', sessionId: 's1', projectPath: sessionPath, gitRemote: null, isGit: false,
  });
  await postJson(server, '/ingest', { projectSlug: 'child', sessionId: 's1', tool: 'Edit', payload: 'x', ...event });
  const stored = db.prepare('SELECT p.slug FROM raw_events r JOIN projects p ON p.id = r.project_id').get().slug;
  const projects = db.prepare('SELECT slug, path, git_remote FROM projects ORDER BY id').all().map((r) => ({ ...r }));
  server.close();
  return { stored, projects };
}

test('moving into a plain subfolder during a session does not make a new project', async () => {
  const { stored, projects } = await ingestFrom({
    sessionPath: '/Users/someone/notes', projectPath: '/Users/someone/notes/drafts', isGit: false,
  });
  assert.strictEqual(stored, 'parent');
  assert.deepStrictEqual(projects, [{ slug: 'parent', path: '/Users/someone/notes', git_remote: null }]);
});

test('a repository, a folder elsewhere, or anything under a session at home keeps its own project', async () => {
  for (const event of [
    { sessionPath: '/Users/someone/notes', projectPath: '/Users/someone/notes/app', isGit: true },
    { sessionPath: '/Users/someone/notes', projectPath: '/Users/someone/notes-old', isGit: false },
    { sessionPath: HOME, projectPath: '/Users/someone/notes', isGit: false },
    { sessionPath: '/Users', projectPath: '/Users/someone/notes', isGit: false },
  ]) {
    const { stored, projects } = await ingestFrom(event);
    assert.strictEqual(stored, 'child', JSON.stringify(event));
    assert.strictEqual(projects[1].path, event.projectPath);
  }
});

test('a project learns its folder and remote later, without the password in the remote', async () => {
  const { server, db } = testServer(registerIngest);
  const base = { projectSlug: 'demo', sessionId: 's1', tool: 'Edit', payload: 'x' };
  await postJson(server, '/ingest', base);
  await postJson(server, '/ingest', { ...base, projectPath: '/w/demo', gitRemote: 'https://me:secret@host/demo.git', isGit: true });
  await postJson(server, '/ingest', { ...base, projectPath: '/w/other-clone', isGit: true });
  const row = db.prepare('SELECT path, git_remote FROM projects').get();
  assert.deepStrictEqual({ ...row }, { path: '/w/demo', git_remote: 'https://host/demo.git' });
  server.close();
});
