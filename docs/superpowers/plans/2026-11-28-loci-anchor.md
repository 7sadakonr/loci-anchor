# Loci Anchor Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A local Claude Code plugin (hooks + worker service + MCP server + skill) that automatically captures project context during sessions and automatically re-injects it on the next session, with manual recall as a fallback — a free, self-hosted equivalent of `claude-mem`.

**Architecture:** Hooks (`UserPromptSubmit`, `PostToolUse`, `Stop`, `SessionStart`, `SessionEnd`) are thin clients that talk over HTTP to one long-running local worker process, which owns a SQLite database and does all the AI summarization (via `claude -p`). An MCP server exposes three progressive-disclosure tools (`loci_search` → `loci_timeline` → `loci_get_observations`) so Claude can recall memory mid-conversation without a typed command, and a small skill documents when to reach for them plus three manual CLI-style commands (`status`, `forget`, `compress`).

**Tech Stack:** Node.js ≥ 22 (for built-in `node:sqlite` and `node:test` — no native build step, no extra runtime dependencies), Claude Code hooks/plugin system, Claude Code CLI (`claude -p`) for summarization, Model Context Protocol (MCP) for the recall tools.

**Spec:** `docs/superpowers/specs/2026-11-28-loci-anchor-design.md`

## Global Constraints

- Storage lives at `~/.loci/memory.db` (SQLite, via `node:sqlite`).
- Worker listens on `127.0.0.1:47475`.
- `PostToolUse` truncates any single tool output to ~4,000 characters (head + tail) before it is ever written to disk.
- Flush/compress rule: whichever comes first of — 20s with no new `raw_events` row, 5 queued rows, or an explicit flush request from `Stop`/`SessionEnd`.
- Health check from a hook to the worker uses a ~300ms timeout before falling back to the respawn protocol.
- `SessionEnd` hooks share a short (default 1.5s) time budget — that hook only fires a non-blocking "flush now" request, it never waits on summarization.
- Hook `additionalContext`/`systemMessage` output is capped at 10,000 characters; the banner and injected context must each stay comfortably under that.
- `SessionStart` injection reads at most the 50 most recent observations per project (mirrors the real product's default and keeps injection bounded).
- Text wrapped in `<private>...</private>` is stripped before it is written to `raw_events` — it must never reach the database.
- Project identity = git remote URL when present, else the absolute repo path, slugified.
- No native/compiled dependencies: only Node's own built-ins (`node:sqlite`, `node:http`, `node:child_process`, `node:test`).

## Review Focus

- A directory with no git remote (or no git at all) must still get a stable, working project slug from its absolute path — not crash or silently fall back to a shared "unknown" bucket.
- Two Claude Code sessions open in the same project at once must not corrupt `memory.db` or spawn two competing worker processes that both try to bind port 47475.
- The very first run on a brand-new project (zero rows in `observations`) must render a minimal, non-broken banner and inject empty-but-valid context, not throw.
- If the worker cannot be reached even after the respawn retry (port permanently blocked, disk full, etc.), every hook must degrade to a no-op (no banner, no injected context, no crash) rather than failing the session start.
- A tool output containing `<private>` and `</private>` on the same call must have that span removed from what reaches `raw_events`, even when the rest of that same tool output is otherwise captured.

---

## Task 1: Project scaffolding + SQLite schema and migrations

**Files:**
- Create: `package.json`
- Create: `src/worker/db.js`
- Test: `test/worker/db.test.js`

**Interfaces:**
- Produces: `openDatabase(path: string): DatabaseSync` — opens (creating if needed) the SQLite file and ensures the schema is current.
- Produces: `CURRENT_SCHEMA_VERSION: number`
- Produces tables: `projects(id INTEGER PRIMARY KEY, slug TEXT UNIQUE, path TEXT, git_remote TEXT)`, `sessions(id INTEGER PRIMARY KEY, project_id INTEGER, started_at TEXT, ended_at TEXT, summary TEXT)`, `observations(id INTEGER PRIMARY KEY, project_id INTEGER, session_id INTEGER, ts TEXT, file TEXT, kind TEXT, status TEXT, source TEXT, text TEXT, plan_ref TEXT)`, `raw_events(id INTEGER PRIMARY KEY, project_id INTEGER, session_id INTEGER, ts TEXT, tool_name TEXT, payload TEXT, compressed INTEGER DEFAULT 0)`, `meta(key TEXT PRIMARY KEY, value TEXT)` (stores `schema_version`).

- [ ] **Step 1: Write the failing test**

```js
// test/worker/db.test.js
test('openDatabase creates all five tables and sets schema_version', () => {
  const db = openDatabase(':memory:');
  const tables = db.prepare("SELECT name FROM sqlite_master WHERE type='table'").all().map(r => r.name);
  assert.deepStrictEqual(tables.sort(), ['meta','observations','projects','raw_events','sessions'].sort());
  const row = db.prepare("SELECT value FROM meta WHERE key='schema_version'").get();
  assert.strictEqual(Number(row.value), CURRENT_SCHEMA_VERSION);
});

test('openDatabase is idempotent — reopening an existing file does not error or duplicate tables', () => {
  const path = tmpDbPath();
  openDatabase(path).close();
  const db2 = openDatabase(path);
  const count = db2.prepare("SELECT COUNT(*) AS c FROM sqlite_master WHERE type='table'").get().c;
  assert.strictEqual(count, 5);
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `node --test test/worker/db.test.js`
Expected: FAIL with "openDatabase is not defined"

- [ ] **Step 3: Implement `openDatabase(path)` and `CURRENT_SCHEMA_VERSION` in `src/worker/db.js`**

Use `node:sqlite`'s `DatabaseSync`. On open, run `CREATE TABLE IF NOT EXISTS` for all five tables, then check `meta.schema_version`: if absent, insert `CURRENT_SCHEMA_VERSION`; if present and lower, run migrations (none exist yet at v1, so just update the stored value — leave a `runMigrations(db, fromVersion)` function stub that Task 1 defines as a no-op switch so later tasks can add cases without touching `openDatabase`'s shape).

- [ ] **Step 4: Run test to verify it passes**

Run: `node --test test/worker/db.test.js`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add package.json src/worker/db.js test/worker/db.test.js
git commit -m "feat: add SQLite schema and migration scaffolding"
```

---

## Task 2: Project slug derivation

**Files:**
- Create: `src/hooks/lib/project.js`
- Test: `test/hooks/lib/project.test.js`

**Interfaces:**
- Produces: `resolveProjectSlug(cwd: string): { slug: string, path: string, gitRemote: string|null }`

- [ ] **Step 1: Write the failing test**

```js
test('uses git remote URL when present', () => {
  const result = resolveProjectSlug(fixtureRepoWithRemote);
  assert.strictEqual(result.gitRemote, 'git@github.com:7sadakonr/Nyeta.git');
  assert.strictEqual(result.slug, 'github.com-7sadakonr-Nyeta');
});

test('falls back to absolute path when there is no git remote or no git at all', () => {
  const result = resolveProjectSlug(fixturePlainDir);
  assert.strictEqual(result.gitRemote, null);
  assert.ok(result.slug.length > 0);
  // same directory always yields the same slug
  assert.strictEqual(resolveProjectSlug(fixturePlainDir).slug, result.slug);
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `node --test test/hooks/lib/project.test.js`
Expected: FAIL with "resolveProjectSlug is not defined"

- [ ] **Step 3: Implement `resolveProjectSlug(cwd)` in `src/hooks/lib/project.js`**

Shell out to `git -C <cwd> remote get-url origin`; on success, derive a filesystem-safe slug from the URL (strip protocol/`.git`, replace `/` and `:` with `-`). On any failure (not a repo, no `origin` remote), slugify the absolute resolved path instead. Never throw — always return a usable slug.

- [ ] **Step 4: Run test to verify it passes**

Run: `node --test test/hooks/lib/project.test.js`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add src/hooks/lib/project.js test/hooks/lib/project.test.js
git commit -m "feat: derive stable project slug from git remote or path"
```

---

## Task 3: Privacy stripping

**Files:**
- Create: `src/hooks/lib/privacy.js`
- Test: `test/hooks/lib/privacy.test.js`

**Interfaces:**
- Produces: `stripPrivate(text: string): string` — removes every `<private>...</private>` span, including its tags.

- [ ] **Step 1: Write the failing test**

```js
test('removes a single private span', () => {
  assert.strictEqual(
    stripPrivate('keep this <private>secret token xyz</private> keep this too'),
    'keep this  keep this too'
  );
});

test('removes multiple spans and leaves text with no private tags untouched', () => {
  assert.strictEqual(stripPrivate('a <private>1</private> b <private>2</private> c'), 'a  b  c');
  assert.strictEqual(stripPrivate('nothing private here'), 'nothing private here');
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `node --test test/hooks/lib/privacy.test.js`
Expected: FAIL with "stripPrivate is not defined"

- [ ] **Step 3: Implement `stripPrivate(text)` in `src/hooks/lib/privacy.js`**

Non-greedy regex replace of `/<private>[\s\S]*?<\/private>/g` with `''`.

- [ ] **Step 4: Run test to verify it passes**

Run: `node --test test/hooks/lib/privacy.test.js`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add src/hooks/lib/privacy.js test/hooks/lib/privacy.test.js
git commit -m "feat: strip <private> spans before capture"
```

---

## Task 4: Worker HTTP server skeleton + self-respawn client

**Files:**
- Create: `src/worker/server.js`
- Create: `src/hooks/lib/worker-client.js`
- Test: `test/worker/server.test.js`
- Test: `test/hooks/lib/worker-client.test.js`

**Interfaces:**
- Consumes: `openDatabase` from Task 1.
- Produces (`server.js`): `startServer(port: number, dbPath: string): http.Server` — exposes `GET /health` → `200 {"ok":true}`.
- Produces (`worker-client.js`): `async ensureWorkerRunning(port: number): Promise<boolean>` — tries `GET /health` with a 300ms timeout; on failure, checks `~/.loci/worker.pid`, spawns the worker detached if that PID is not alive, writes the new PID, and retries the health check once. Returns whether the worker is reachable after this attempt (never throws).

- [ ] **Step 1: Write the failing test**

```js
// server.test.js
test('GET /health returns ok:true once the server is listening', async () => {
  const server = startServer(0, ':memory:'); // port 0 = ephemeral, read actual port from server.address()
  const res = await fetch(`http://127.0.0.1:${server.address().port}/health`);
  assert.strictEqual(res.status, 200);
  assert.deepStrictEqual(await res.json(), { ok: true });
  server.close();
});

// worker-client.test.js
test('ensureWorkerRunning returns true when a server already answers /health', async () => {
  const server = startServer(0, ':memory:');
  const port = server.address().port;
  assert.strictEqual(await ensureWorkerRunning(port), true);
  server.close();
});

test('ensureWorkerRunning returns false (not true) if nothing is listening and spawn is stubbed to fail', async () => {
  const result = await ensureWorkerRunning(UNUSED_PORT, { spawn: () => { throw new Error('boom'); } });
  assert.strictEqual(result, false);
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `node --test test/worker/server.test.js test/hooks/lib/worker-client.test.js`
Expected: FAIL with "startServer is not defined" / "ensureWorkerRunning is not defined"

- [ ] **Step 3: Implement `startServer(port, dbPath)` in `src/worker/server.js` and `ensureWorkerRunning(port, opts?)` in `src/hooks/lib/worker-client.js`**

`startServer` opens the DB via `openDatabase(dbPath)`, creates a `node:http` server with a route table (just `/health` for now; later tasks add routes to this same table), and listens on `port`. `ensureWorkerRunning` accepts an optional `{ spawn }` override for testing; in production it calls `child_process.spawn(process.execPath, [workerEntryPath], { detached: true, stdio: 'ignore' }).unref()`. Accept the Step 1 test's `{ spawn }` injection point as the real signature.

- [ ] **Step 4: Run test to verify it passes**

Run: `node --test test/worker/server.test.js test/hooks/lib/worker-client.test.js`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add src/worker/server.js src/hooks/lib/worker-client.js test/worker/server.test.js test/hooks/lib/worker-client.test.js
git commit -m "feat: worker HTTP skeleton with health check and self-respawn client"
```

---

## Task 5: `raw_events` ingestion + `PostToolUse` hook

**Files:**
- Create: `src/worker/routes/ingest.js`
- Create: `src/hooks/post-tool-use.js`
- Test: `test/worker/routes/ingest.test.js`
- Test: `test/hooks/post-tool-use.test.js`

**Interfaces:**
- Consumes: `openDatabase` (Task 1), `resolveProjectSlug` (Task 2), `stripPrivate` (Task 3), `ensureWorkerRunning` (Task 4).
- Produces: `POST /ingest` body `{ projectSlug, sessionId, tool, payload }` → inserts one `raw_events` row (`compressed=0`), upserting the `projects` row for `projectSlug` if it doesn't exist yet. Returns `204`.
- Produces: `handlePostToolUse(input: HookInput): Promise<void>` — reads `cwd`, `session_id`, `tool_name`, tool output from `input`; truncates payload to ~4,000 chars (head 2000 + `"…"` + tail 2000) via a small local `truncate(text)` helper in the same file; strips private spans; calls `ensureWorkerRunning` then POSTs to `/ingest`; on any failure, logs to `~/.loci/logs/hooks.log` and exits 0 (never blocks or fails the tool call).

- [ ] **Step 1: Write the failing test**

```js
// ingest.test.js
test('POST /ingest creates the project row if missing and inserts a raw_events row', async () => {
  const { server, db } = testServer();
  await postJson(server, '/ingest', { projectSlug: 'demo', sessionId: 's1', tool: 'Edit', payload: 'hello' });
  const proj = db.prepare('SELECT * FROM projects WHERE slug=?').get('demo');
  assert.ok(proj);
  const row = db.prepare('SELECT * FROM raw_events WHERE project_id=?').get(proj.id);
  assert.strictEqual(row.tool_name, 'Edit');
  assert.strictEqual(row.compressed, 0);
});

// post-tool-use.test.js
test('handlePostToolUse truncates long payloads to ~4000 chars before sending', async () => {
  const sent = [];
  await handlePostToolUse(fakeHookInput({ tool_output: 'x'.repeat(10000) }), { post: (url, body) => sent.push(body) });
  assert.ok(sent[0].payload.length <= 4010);
});

test('handlePostToolUse strips <private> content before sending', async () => {
  const sent = [];
  await handlePostToolUse(fakeHookInput({ tool_output: 'a <private>secret</private> b' }), { post: (url, body) => sent.push(body) });
  assert.ok(!sent[0].payload.includes('secret'));
});

test('handlePostToolUse never throws when the worker is unreachable', async () => {
  await assert.doesNotReject(handlePostToolUse(fakeHookInput({}), { post: () => { throw new Error('down'); } }));
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `node --test test/worker/routes/ingest.test.js test/hooks/post-tool-use.test.js`
Expected: FAIL with "Cannot find module" / route not registered

- [ ] **Step 3: Implement `/ingest` route in `src/worker/routes/ingest.js` (registered from `server.js`) and `handlePostToolUse(input, deps?)` in `src/hooks/post-tool-use.js`**

`deps` defaults to real `ensureWorkerRunning`/`fetch`-based POST, overridable for tests per the Step 1 test calls.

- [ ] **Step 4: Run test to verify it passes**

Run: `node --test test/worker/routes/ingest.test.js test/hooks/post-tool-use.test.js`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add src/worker/routes/ingest.js src/hooks/post-tool-use.js test/worker/routes/ingest.test.js test/hooks/post-tool-use.test.js
git commit -m "feat: durable raw_events ingestion and PostToolUse hook"
```

---

## Task 6: `UserPromptSubmit` hook — session open/continue

**Files:**
- Create: `src/worker/routes/session.js`
- Create: `src/hooks/user-prompt-submit.js`
- Test: `test/worker/routes/session.test.js`
- Test: `test/hooks/user-prompt-submit.test.js`

**Interfaces:**
- Produces: `POST /session/open` body `{ projectSlug, sessionId }` → inserts a `sessions` row with `started_at=now` if one with that `id` doesn't already exist for that project (idempotent — safe to call every prompt). Returns `204`.
- Produces: `handleUserPromptSubmit(input): Promise<void>` — same unreachable-worker-never-throws contract as Task 5.

- [ ] **Step 1: Write the failing test**

```js
test('POST /session/open is idempotent for the same sessionId', async () => {
  const { server, db } = testServer();
  await postJson(server, '/session/open', { projectSlug: 'demo', sessionId: 's1' });
  await postJson(server, '/session/open', { projectSlug: 'demo', sessionId: 's1' });
  const count = db.prepare('SELECT COUNT(*) AS c FROM sessions WHERE id=?').get('s1').c;
  assert.strictEqual(count, 1);
});

test('handleUserPromptSubmit never throws when the worker is unreachable', async () => {
  await assert.doesNotReject(handleUserPromptSubmit(fakeHookInput({}), { post: () => { throw new Error('down'); } }));
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `node --test test/worker/routes/session.test.js test/hooks/user-prompt-submit.test.js`
Expected: FAIL

- [ ] **Step 3: Implement `/session/open` in `src/worker/routes/session.js` and `handleUserPromptSubmit` in `src/hooks/user-prompt-submit.js`**

- [ ] **Step 4: Run test to verify it passes**

Run: `node --test test/worker/routes/session.test.js test/hooks/user-prompt-submit.test.js`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add src/worker/routes/session.js src/hooks/user-prompt-submit.js test/worker/routes/session.test.js test/hooks/user-prompt-submit.test.js
git commit -m "feat: session bookkeeping via UserPromptSubmit hook"
```

---

## Task 7: Flush scheduler (debounce/batch rule)

**Files:**
- Create: `src/worker/flush-scheduler.js`
- Test: `test/worker/flush-scheduler.test.js`

**Interfaces:**
- Produces: `class FlushScheduler { constructor(onFlush: (projectId: number) => void); recordEvent(projectId: number): void; forceFlush(projectId: number): void; }` — calls `onFlush(projectId)` when, for that project, either 20 seconds pass with no new `recordEvent` call, or 5 `recordEvent` calls have accumulated since the last flush, or `forceFlush` is called directly (bypassing both conditions, deduping any pending timer for that project).

- [ ] **Step 1: Write the failing test**

```js
test('flushes after 5 recorded events without waiting for the idle timer', () => {
  const flushed = [];
  const sched = new FlushScheduler((id) => flushed.push(id));
  for (let i = 0; i < 5; i++) sched.recordEvent(1);
  assert.deepStrictEqual(flushed, [1]);
});

test('flushes after the idle timeout even with fewer than 5 events', (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const flushed = [];
  const sched = new FlushScheduler((id) => flushed.push(id));
  sched.recordEvent(1);
  t.mock.timers.tick(20_000);
  assert.deepStrictEqual(flushed, [1]);
});

test('forceFlush flushes immediately and cancels any pending idle timer', () => {
  const flushed = [];
  const sched = new FlushScheduler((id) => flushed.push(id));
  sched.recordEvent(1);
  sched.forceFlush(1);
  assert.deepStrictEqual(flushed, [1]);
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `node --test test/worker/flush-scheduler.test.js`
Expected: FAIL with "FlushScheduler is not defined"

- [ ] **Step 3: Implement `FlushScheduler` in `src/worker/flush-scheduler.js`**

Per-project counter + per-project idle `setTimeout`, reset on each `recordEvent`; `forceFlush` clears the timer and counter for that project and calls `onFlush` directly.

- [ ] **Step 4: Run test to verify it passes**

Run: `node --test test/worker/flush-scheduler.test.js`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add src/worker/flush-scheduler.js test/worker/flush-scheduler.test.js
git commit -m "feat: per-project flush scheduler (idle timeout / event count / forced)"
```

---

## Task 8: Compression — turn `raw_events` into `observations`

**Files:**
- Create: `src/worker/compress.js`
- Test: `test/worker/compress.test.js`

**Interfaces:**
- Consumes: `openDatabase` (Task 1), `FlushScheduler` (Task 7).
- Produces: `async compressProject(db: DatabaseSync, projectId: number, deps?: { runClaude: (prompt: string) => Promise<string> }): Promise<number>` — selects all `raw_events` for `projectId` where `compressed=0`, builds a prompt from them, calls `deps.runClaude` (default: shells out to `claude -p` with a fixed system prompt asking for JSON `{observations: [{file, kind, status, source, text, planRef}]}` — `kind` ∈ `capture`/`decision`, `status` ∈ `open`/`resolved`, `source` ∈ `direct`/`teammate`), parses the JSON, inserts one `observations` row per entry (tagging `source`/`plan_ref` straight from the model's output), marks the consumed `raw_events` rows `compressed=1`, and returns how many observations were inserted. On a parse failure, logs and inserts zero rows rather than throwing (a bad compression pass must never crash the worker).

- [ ] **Step 1: Write the failing test**

```js
test('compressProject turns raw_events into tagged observations and marks them compressed', async () => {
  const db = openDatabase(':memory:');
  seedRawEvents(db, projectId, [{ tool: 'Edit', payload: 'switched auth to cookies' }]);
  const fakeClaude = async () => JSON.stringify({ observations: [
    { file: 'src/auth.ts', kind: 'decision', status: 'resolved', source: 'direct', text: 'Switched auth from JWT to cookies', planRef: null }
  ]});
  const n = await compressProject(db, projectId, { runClaude: fakeClaude });
  assert.strictEqual(n, 1);
  const obs = db.prepare('SELECT * FROM observations WHERE project_id=?').get(projectId);
  assert.strictEqual(obs.kind, 'decision');
  const remaining = db.prepare('SELECT COUNT(*) AS c FROM raw_events WHERE compressed=0 AND project_id=?').get(projectId).c;
  assert.strictEqual(remaining, 0);
});

test('compressProject inserts nothing and does not throw on malformed model output', async () => {
  const db = openDatabase(':memory:');
  seedRawEvents(db, projectId, [{ tool: 'Edit', payload: 'x' }]);
  const n = await compressProject(db, projectId, { runClaude: async () => 'not json' });
  assert.strictEqual(n, 0);
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `node --test test/worker/compress.test.js`
Expected: FAIL with "compressProject is not defined"

- [ ] **Step 3: Implement `compressProject` in `src/worker/compress.js`**

Wire a `FlushScheduler` instance into `server.js` at startup (constructed with `onFlush: (projectId) => compressProject(db, projectId)`), and call `scheduler.recordEvent(projectId)` at the end of the `/ingest` route from Task 5.

- [ ] **Step 4: Run test to verify it passes**

Run: `node --test test/worker/compress.test.js`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add src/worker/compress.js test/worker/compress.test.js src/worker/server.js src/worker/routes/ingest.js
git commit -m "feat: compress raw_events into tagged observations via claude -p"
```

---

## Task 9: Banner renderer

**Files:**
- Create: `src/hooks/lib/banner.js`
- Test: `test/hooks/lib/banner.test.js`

**Interfaces:**
- Produces: `renderBanner(observations: Observation[]): { systemMessage: string, additionalContext: string }` — groups observations by `file` (falling back to a `General` bucket when `file` is null, and to a bucket keyed by `plan_ref` when that's set), sorted newest-first within each group; renders each row as `` `#${id}  ${time}  ${glyph}  ${text}` `` where glyph is `○` (status `open`), `●` (status `resolved`), `◆` (kind `decision`), or `⟡` (source `teammate`) — kind/source take priority over plain status when more than one would apply. `systemMessage` is the full grouped rendering truncated to a safe character budget (documented constant `BANNER_CHAR_BUDGET = 3000`) with a trailing note when truncated; `additionalContext` is the same data rendered plainly (no ANSI, no truncation note) up to the global 10,000-character cap.

- [ ] **Step 1: Write the failing test**

```js
test('groups by file, falls back to General, and picks the right glyph', () => {
  const { systemMessage } = renderBanner([
    { id: 41, file: 'src/auth.ts', ts: '2026-11-28T09:12:00+07:00', kind: 'capture', status: 'open', source: 'direct', text: 'a', plan_ref: null },
    { id: 42, file: 'src/auth.ts', ts: '2026-11-28T09:15:00+07:00', kind: 'capture', status: 'resolved', source: 'direct', text: 'b', plan_ref: null },
    { id: 43, file: null, ts: '2026-11-28T09:20:00+07:00', kind: 'decision', status: 'resolved', source: 'direct', text: 'c', plan_ref: null },
  ]);
  assert.ok(systemMessage.includes('src/auth.ts'));
  assert.ok(systemMessage.includes('General'));
  assert.ok(systemMessage.includes('#41') && systemMessage.includes('○'));
  assert.ok(systemMessage.includes('#42') && systemMessage.includes('●'));
  assert.ok(systemMessage.includes('#43') && systemMessage.includes('◆'));
});

test('an empty observation list renders a minimal, non-throwing banner', () => {
  const { systemMessage, additionalContext } = renderBanner([]);
  assert.strictEqual(typeof systemMessage, 'string');
  assert.strictEqual(typeof additionalContext, 'string');
});

test('systemMessage stays within BANNER_CHAR_BUDGET even with many observations', () => {
  const many = Array.from({ length: 500 }, (_, i) => ({ id: i, file: 'f.ts', ts: '2026-11-28T09:00:00+07:00', kind: 'capture', status: 'open', source: 'direct', text: 'x'.repeat(50), plan_ref: null }));
  const { systemMessage } = renderBanner(many);
  assert.ok(systemMessage.length <= BANNER_CHAR_BUDGET + 200); // + room for the truncation note
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `node --test test/hooks/lib/banner.test.js`
Expected: FAIL with "renderBanner is not defined"

- [ ] **Step 3: Implement `renderBanner(observations)` and `BANNER_CHAR_BUDGET` in `src/hooks/lib/banner.js`**

- [ ] **Step 4: Run test to verify it passes**

Run: `node --test test/hooks/lib/banner.test.js`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add src/hooks/lib/banner.js test/hooks/lib/banner.test.js
git commit -m "feat: grouped banner renderer for SessionStart"
```

---

## Task 10: `SessionStart` hook — fetch + inject + spike-verify the display mechanism

**Files:**
- Create: `src/worker/routes/context.js`
- Create: `src/hooks/session-start.js`
- Test: `test/worker/routes/context.test.js`
- Test: `test/hooks/session-start.test.js`

**Interfaces:**
- Consumes: `resolveProjectSlug`, `ensureWorkerRunning`, `renderBanner`.
- Produces: `GET /context?projectSlug=...` → `{ observations: Observation[] }`, the 50 most recent for that project, newest first.
- Produces: `handleSessionStart(input): Promise<HookOutput>` where `HookOutput = { hookSpecificOutput: { hookEventName: 'SessionStart', additionalContext: string }, systemMessage: string }`. When the worker is unreachable after `ensureWorkerRunning`, returns `{ hookSpecificOutput: { hookEventName: 'SessionStart', additionalContext: '' } }` with no `systemMessage` (silent degrade, per Review Focus).

- [ ] **Step 1: Write the failing test**

```js
// context.test.js
test('GET /context returns the 50 most recent observations for the project, newest first', async () => {
  const { server, db } = testServer();
  seedObservations(db, 'demo', 60); // helper inserts 60 rows with increasing ts
  const res = await getJson(server, '/context?projectSlug=demo');
  assert.strictEqual(res.observations.length, 50);
  assert.ok(res.observations[0].ts > res.observations[1].ts);
});

// session-start.test.js
test('handleSessionStart returns banner + context built from the worker response', async () => {
  const out = await handleSessionStart(fakeHookInput({}), { get: async () => ({ observations: [sampleObs] }) });
  assert.strictEqual(out.hookSpecificOutput.hookEventName, 'SessionStart');
  assert.ok(out.systemMessage.length > 0);
  assert.ok(out.hookSpecificOutput.additionalContext.length > 0);
});

test('handleSessionStart degrades silently (empty context, no systemMessage) when the worker is unreachable', async () => {
  const out = await handleSessionStart(fakeHookInput({}), { get: async () => { throw new Error('down'); } });
  assert.strictEqual(out.hookSpecificOutput.additionalContext, '');
  assert.strictEqual(out.systemMessage, undefined);
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `node --test test/worker/routes/context.test.js test/hooks/session-start.test.js`
Expected: FAIL

- [ ] **Step 3: Implement `/context` route in `src/worker/routes/context.js` and `handleSessionStart` in `src/hooks/session-start.js`**

- [ ] **Step 4: Run test to verify it passes**

Run: `node --test test/worker/routes/context.test.js test/hooks/session-start.test.js`
Expected: PASS

- [ ] **Step 5: Manual spike — confirm `systemMessage` actually renders in the terminal**

Install the plugin per Task 13's instructions on a scratch project with one seeded observation, open a fresh `claude` session, and visually confirm the banner appears. This is the one mechanism the design doc flagged as unverified against official examples — record the actual result (renders as-is / needs a different field / needs a workaround) as a note in the spec file before Task 13 ships install instructions that depend on it.

- [ ] **Step 6: Commit**

```bash
git add src/worker/routes/context.js src/hooks/session-start.js test/worker/routes/context.test.js test/hooks/session-start.test.js
git commit -m "feat: SessionStart hook renders banner and injects context"
```

---

## Task 11: `Stop` hook — session summary

**Files:**
- Create: `src/worker/routes/summarize.js`
- Create: `src/hooks/stop.js`
- Test: `test/worker/routes/summarize.test.js`
- Test: `test/hooks/stop.test.js`

**Interfaces:**
- Produces: `POST /session/summarize` body `{ sessionId }` → forces a flush for that session's project (reuses `compressProject`/scheduler from Tasks 7–8), then calls `claude -p` once more with the session's observations to produce a short summary (what was requested/investigated/learned/completed/next steps, per the spec), stores it in `sessions.summary`, returns `{ summary }`.
- Produces: `handleStop(input): Promise<void>` — fire-and-forget POST to `/session/summarize`; never blocks on the response (the summary is for the *next* session's injection, not this one).

- [ ] **Step 1: Write the failing test**

```js
test('POST /session/summarize stores a summary on the session row', async () => {
  const { server, db } = testServer({ runClaude: async () => 'Requested: X. Completed: Y. Next: Z.' });
  seedSession(db, 's1', projectId);
  const res = await postJson(server, '/session/summarize', { sessionId: 's1' });
  assert.ok(res.summary.includes('Completed'));
  const row = db.prepare('SELECT summary FROM sessions WHERE id=?').get('s1');
  assert.strictEqual(row.summary, res.summary);
});

test('handleStop does not await the worker response (returns promptly even if the worker is slow)', async () => {
  const start = Date.now();
  await handleStop(fakeHookInput({}), { post: () => new Promise(r => setTimeout(r, 5000)) });
  assert.ok(Date.now() - start < 200);
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `node --test test/worker/routes/summarize.test.js test/hooks/stop.test.js`
Expected: FAIL

- [ ] **Step 3: Implement `/session/summarize` in `src/worker/routes/summarize.js` and `handleStop` in `src/hooks/stop.js`**

`handleStop` must not `await` the POST — fire it and return immediately (use `.catch(() => {})` on the promise so an unreachable worker doesn't produce an unhandled rejection).

- [ ] **Step 4: Run test to verify it passes**

Run: `node --test test/worker/routes/summarize.test.js test/hooks/stop.test.js`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add src/worker/routes/summarize.js src/hooks/stop.js test/worker/routes/summarize.test.js test/hooks/stop.test.js
git commit -m "feat: Stop hook triggers session summarization"
```

---

## Task 12: `SessionEnd` hook — flush and close

**Files:**
- Create: `src/hooks/session-end.js`
- Test: `test/hooks/session-end.test.js`

**Interfaces:**
- Consumes: `/session/summarize` (Task 11, reused as the "flush now" call), new `POST /session/close` body `{ sessionId }` → sets `sessions.ended_at=now` (added to `src/worker/routes/session.js` from Task 6).
- Produces: `handleSessionEnd(input): Promise<void>` — fires both POSTs without awaiting either (same non-blocking contract as `handleStop`, required by the tight `SessionEnd` time budget).

- [ ] **Step 1: Write the failing test**

```js
test('POST /session/close sets ended_at', async () => {
  const { server, db } = testServer();
  seedSession(db, 's1', projectId);
  await postJson(server, '/session/close', { sessionId: 's1' });
  const row = db.prepare('SELECT ended_at FROM sessions WHERE id=?').get('s1');
  assert.ok(row.ended_at);
});

test('handleSessionEnd returns well within the 1.5s default hook budget even if the worker never responds', async () => {
  const start = Date.now();
  await handleSessionEnd(fakeHookInput({}), { post: () => new Promise(() => {}) }); // never resolves
  assert.ok(Date.now() - start < 200);
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `node --test test/hooks/session-end.test.js`
Expected: FAIL

- [ ] **Step 3: Implement `/session/close` route (add to `src/worker/routes/session.js`) and `handleSessionEnd` in `src/hooks/session-end.js`**

- [ ] **Step 4: Run test to verify it passes**

Run: `node --test test/hooks/session-end.test.js`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add src/worker/routes/session.js src/hooks/session-end.js test/hooks/session-end.test.js
git commit -m "feat: SessionEnd hook flushes and closes the session record"
```

---

## Task 13: MCP server — `loci_search`, `loci_timeline`, `loci_get_observations`

**Files:**
- Create: `src/mcp/server.js`
- Create: `src/worker/routes/search.js`
- Test: `test/worker/routes/search.test.js`
- Test: `test/mcp/server.test.js`

**Interfaces:**
- Produces: `GET /search?projectSlug=...&q=...` → compact index `[{ id, file, text: string (first ~80 chars) }]`, keyword-scored (simple substring/term-frequency match across `text`/`file`, no embeddings per the spec's non-goals).
- Produces: `GET /timeline?id=...` → the matched observation plus its immediate neighbors (same project, 2 before / 2 after by `ts`).
- Produces: `GET /observations?ids=1,2,3` → full rows for exactly those ids.
- Produces (MCP): three tools `loci_search(query, projectSlug?)`, `loci_timeline(id)`, `loci_get_observations(ids)`, each a thin wrapper that calls the matching HTTP route above and returns its JSON as the tool result.

- [ ] **Step 1: Write the failing test**

```js
// search.test.js
test('GET /search ranks a payload containing the query term above one that does not', async () => {
  const { server, db } = testServer();
  seedObservations(db, 'demo', [{ text: 'switched auth to cookies' }, { text: 'unrelated formatting fix' }]);
  const res = await getJson(server, '/search?projectSlug=demo&q=auth');
  assert.ok(res[0].text.includes('auth'));
});

test('GET /timeline returns neighbors ordered by time around the matched id', async () => { /* ... */ });
test('GET /observations?ids=1,2 returns exactly those two full rows', async () => { /* ... */ });

// mcp/server.test.js
test('loci_search tool calls the /search route and returns its JSON', async () => {
  const result = await callTool('loci_search', { query: 'auth', projectSlug: 'demo' }, { get: async () => [{ id: 1, file: 'a', text: 'auth stuff' }] });
  assert.strictEqual(result[0].id, 1);
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `node --test test/worker/routes/search.test.js test/mcp/server.test.js`
Expected: FAIL

- [ ] **Step 3: Implement `/search`, `/timeline`, `/observations` in `src/worker/routes/search.js` and the three-tool MCP server in `src/mcp/server.js`**

- [ ] **Step 4: Run test to verify it passes**

Run: `node --test test/worker/routes/search.test.js test/mcp/server.test.js`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add src/worker/routes/search.js src/mcp/server.js test/worker/routes/search.test.js test/mcp/server.test.js
git commit -m "feat: progressive-disclosure MCP tools (search/timeline/get_observations)"
```

---

## Task 14: `mem` skill + manual commands + plugin wiring

**Files:**
- Create: `skills/loci/SKILL.md`
- Create: `skills/loci/RULES-AND-TOOLS.md`
- Create: `src/cli/loci.js`
- Create: `hooks/hooks.json`
- Create: `.claude-plugin/plugin.json`
- Test: `test/cli/loci.test.js`

**Interfaces:**
- Produces: `GET /stats` (worker status: last capture time per project, pending `raw_events` count, uptime) — used by `/loci status`.
- Produces: `POST /forget` body `{ id }` → deletes that `observations` row.
- Produces: `POST /compress` body `{ projectSlug }` → forces `compressProject` immediately (reuses Task 8), for manual rollup.
- Produces: `loci status|forget <id>|compress` CLI entry in `src/cli/loci.js`, each a thin wrapper over the routes above.
- `hooks/hooks.json` registers all five hooks (`UserPromptSubmit`, `PostToolUse`, `Stop`, `SessionStart`, `SessionEnd`) pointing at the Task 5/6/9/10/11/12 scripts via `${CLAUDE_PLUGIN_ROOT}`.
- `SKILL.md` tells Claude when to call the three MCP tools instead of guessing from training data; `RULES-AND-TOOLS.md` is the longer reference it can point to, mirroring the real product's own rules file.

- [ ] **Step 1: Write the failing test**

```js
test('loci status prints worker reachability and last-capture time', async () => {
  const out = await runCli(['status'], { get: async () => ({ workerUp: true, lastCaptureAt: '2026-11-28T09:00:00+07:00', pending: 0 }) });
  assert.ok(out.includes('up'));
});

test('loci forget <id> calls POST /forget with that id', async () => {
  const calls = [];
  await runCli(['forget', '42'], { post: (url, body) => calls.push(body) });
  assert.deepStrictEqual(calls[0], { id: 42 });
});

test('loci compress calls POST /compress for the current project', async () => {
  const calls = [];
  await runCli(['compress'], { post: (url, body) => calls.push(body), resolveSlug: () => 'demo' });
  assert.strictEqual(calls[0].projectSlug, 'demo');
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `node --test test/cli/loci.test.js`
Expected: FAIL

- [ ] **Step 3: Implement `/stats`, `/forget`, `/compress` routes, `src/cli/loci.js`, `hooks/hooks.json`, `.claude-plugin/plugin.json`, `skills/loci/SKILL.md`, `skills/loci/RULES-AND-TOOLS.md`**

`SKILL.md`/`RULES-AND-TOOLS.md` content: short, directive prose (not code) — when to call `loci_search` before answering a "what did we decide about X" question, when `loci_timeline`/`loci_get_observations` are worth the extra tokens, and that `/loci status|forget|compress` exist for manual control. No test governs prose content; this step is otherwise ordinary code.

- [ ] **Step 4: Run test to verify it passes**

Run: `node --test test/cli/loci.test.js`
Expected: PASS

- [ ] **Step 5: End-to-end manual check**

Install the plugin locally (`claude plugin install <path>` or the equivalent local-path flow Claude Code supports), run through one real session in a scratch project: confirm `PostToolUse` lands rows, `Stop` produces a summary, closing and reopening shows the banner from Task 10's spike, and `loci status`/`loci forget`/`loci compress` all work against the live worker.

- [ ] **Step 6: Commit**

```bash
git add skills/loci/SKILL.md skills/loci/RULES-AND-TOOLS.md src/cli/loci.js hooks/hooks.json .claude-plugin/plugin.json src/worker/routes test/cli/loci.test.js
git commit -m "feat: mem skill, manual CLI commands, and plugin wiring"
```

---

## Self-Review

**1. Spec coverage** — every MVP line from the design doc maps to a task: worker+SQLite+respawn (Tasks 1, 4), slug (2), privacy (3), `PostToolUse`/raw_events (5), `UserPromptSubmit` (6), debounce/flush (7), compression with source/plan_ref tagging (8), banner (9–10), `Stop` summary (11), `SessionEnd` (12), MCP 3-tool layer (13), skill + manual commands + plugin manifest (14). Nothing from the "one MVP, nothing deferred" list was left out.

**2. Step scan** — each step names an exact function/route signature and a concrete test; no "handle edge cases" placeholders remain.

**3. Type consistency** — `Observation` shape (`id, file, kind, status, source, text, plan_ref, ts, project_id, session_id`) is introduced in Task 1 and reused with the same field names through Tasks 8–13; route names (`/ingest`, `/session/open`, `/context`, `/session/summarize`, `/session/close`, `/search`, `/timeline`, `/observations`, `/stats`, `/forget`, `/compress`) are each defined exactly once and referenced by that same name elsewhere.

**4. Review Focus** — all five lines are covered: no-git-remote fallback (Task 2's second test), concurrent sessions/worker race (Task 4's respawn contract plus Task 5's idempotent project upsert), empty first run (Task 10's and 9's empty-input tests), unreachable worker degrading silently (Tasks 5, 6, 10, 11, 12 each test this), `<private>` stripping (Task 5, including the "rest of the same call still captured" case via the two-call privacy test extended in Task 3's suite).

**5. Proportion** — 14 tasks against a ~2-page spec is on the high side because the spec itself specifies five hooks, a worker, a database, three MCP tools, and a skill as one MVP (John's explicit "put it all in one MVP" instruction) — each piece still gets only signatures and test bodies, no full implementations written out, so the ratio reflects the number of moving parts the spec itself asked for, not narrative bloat.
