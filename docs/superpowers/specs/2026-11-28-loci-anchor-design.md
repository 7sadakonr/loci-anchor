# Loci Anchor — Design Doc

Date: 2026-11-28
Author: Claude (with John / เจษฎากร ม่วงวิจิตร)
Status: Draft, pending approval

## Intent and why

John wants Claude Code to remember project context across sessions and
across projects automatically — the same value the paid `claude-mem`
plugin (thedotmack/claude-mem) sells — without paying for it, built and
owned by himself.

Today, Claude Code forgets everything once a session ends unless the
user manually re-explains context or maintains a CLAUDE.md by hand.
John wants: (1) Claude to pick up where it left off on a given project
without him re-explaining, and (2) patterns/preferences learned on one
project (e.g. his coding conventions, stack choices) to carry over to
other projects he works on.

## Goals

1. **Automatic capture** — after meaningful work in a session, key
   decisions, file changes, and learnings get written to persistent
   storage without John typing a command.
2. **Automatic injection** — when a new session starts in a project,
   relevant past context for *that* project is added to Claude's
   context automatically.
3. **Cross-project memory** — patterns and preferences that recur
   across different projects (conventions, stack choices, recurring
   mistakes to avoid) are stored once and surface everywhere.
4. **Manual recall commands** — John can explicitly ask to search,
   list, inspect stats, or delete memories, for when he wants to look
   something up or clean up.
5. **Self-managing growth** — old memory doesn't grow forever; it gets
   condensed on a cadence so files stay small and relevant.
6. **Zero marginal cost** — uses only the Claude Code usage John
   already has (shelling out to `claude -p` for summarization) and
   local files. No paid APIs, no external services.

## Non-goals

- Syncing memory between multiple machines. Single machine, local
  files only.
- True vector/semantic embeddings. Search is keyword/recency scoring,
  optionally handed to Claude itself for a final relevance pass —
  no embedding model or vector DB.
- A GUI or dashboard. Everything is plain files + CLI/skill commands.
- Reproducing `claude-mem`'s exact file formats or codebase. This
  reimplements the *behavior* John wants, not the product.

## Anti-goals (would make this a failure even if it "works")

- Injecting so much stale or irrelevant context that sessions get
  noisier or slower to start. Injected context must be capped and
  prioritized by recency/relevance.
- Silent, opaque writes John can't see or undo. Everything lands in
  plain JSONL/Markdown files he can open, and `forget`/`compress` give
  him control.
- Hooks that make every single turn feel slower. Anything that calls
  a model for summarization must run in the background, not block
  Claude's response.

## Constraints

- Runs on John's own machine inside Claude Code; this session can only
  build and hand over the files — John installs and tests them
  locally (no device bridge is connected to his computer right now).
- Needs Node.js available locally (reasonable given he's a web
  developer already running Claude Code).
- Hook mechanics are fixed by Claude Code itself, confirmed from the
  official docs:
  - `SessionStart` fires on startup/resume/clear/compact/fork and is
    the only place that can inject automatic context, via
    `hookSpecificOutput.additionalContext` (capped at 10,000
    characters).
  - `Stop` fires every time Claude finishes responding — i.e. **every
    turn**, not just at the end of a session — so it must never run a
    blocking, expensive summarization call directly, or every reply
    would feel slower.
  - `SessionEnd` fires once when a session actually terminates, but
    hooks on it share a **1.5 second default time budget** (can be
    raised per-hook up to 60s) and have no decision control — good
    for a quick finalize/compact pass, not for a long LLM call unless
    the timeout is explicitly raised.
  - `PreCompact` fires before Claude Code's own context compaction —
    useful as a safety net so a long session's context isn't lost
    when it gets compacted.
  - Both `~/.claude/settings.json` (global, all projects) and a
    plugin's `hooks/hooks.json` can register hooks; a plain SKILL.md
    cannot — a skill only loads when invoked or matched, it can't
    fire on its own on session start/stop.

## Approaches considered

- **A. Manual-only skill** — no hooks, John has to ask Claude to save
  or recall context every time. Rejected: doesn't deliver the "it just
  remembers" value that's the whole point.
- **B. Hook-driven automatic capture + injection** (chosen) — hooks do
  the automatic capture/recall; a skill layered on top gives manual
  override commands (search, list, stats, forget, compress). This is
  the closest match to `claude-mem`'s behavior.
- **C. Hybrid, manual first then hooks later** — ship A, add hooks as
  a v2. Rejected per John's answer: he wants the full automatic
  version now, reviewed once, not staged.

## How it's built (my call)

A bare "skill" can't register hooks, so this ships as a small local
**Claude Code plugin** (not published anywhere — installed from a
local folder) bundling:

- `skills/loci/SKILL.md` — the manual commands (search, list, stats,
  forget, compress, global, status).
- `hooks/hooks.json` — registers the `SessionStart`, `Stop`, and
  `SessionEnd` hooks below.
- `scripts/*.js` (Node.js) — the actual logic the hooks and skill call
  into. Chosen over Python/shell-only because John already has Node
  everywhere and JSON handling is simplest there.

### Storage layout (`~/.loci/`)

```
~/.loci/
  config.json                  # thresholds, model name, injection budget
  global/
    patterns.md                # cross-project conventions & preferences
    candidates.jsonl           # auto-suggested global patterns awaiting promotion
  projects/
    <project-slug>/
      memory.jsonl             # chronological captured entries (raw, recent)
      rollup.md                # condensed history of older entries
  logs/
    hooks.log                  # for debugging hook runs
```

`<project-slug>` is derived from the git remote URL if there is one,
else the absolute repo path — stable even if John renames the folder
locally but keeps the same remote.

Each `memory.jsonl` line:
```json
{"ts":"2026-11-28T09:00:00+07:00","session_id":"...","type":"capture",
 "summary":"Switched auth from JWT to session cookies","decisions":[...],
 "files":["src/auth/*.ts"],"tags":["auth","breaking-change"]}
```

### Capture (automatic, via `Stop` hook)

On every `Stop` event, the hook spawns a **detached, non-blocking**
Node process (fire-and-forget — Claude's reply is never delayed) that:
1. Reads only the transcript slice since the last capture (so cost
   stays small and proportional to the turn, not the whole session).
2. Skips turns with nothing memory-worthy (no file edits, no explicit
   decisions, pure Q&A) using a cheap heuristic before ever calling a
   model.
3. For turns worth keeping, calls `claude -p` headless with a small,
   fast model to extract a short structured entry (summary, decisions,
   files touched, tags) and appends it to that project's `memory.jsonl`.
4. Separately flags anything that looks like a cross-project pattern
   (a stated preference, a recurring convention) into
   `global/candidates.jsonl` — these are *suggested*, not
   auto-promoted; John promotes them with `/loci global promote` or
   by replying to a prompt, so `global/patterns.md` never fills with
   noise he didn't actually confirm.

### Finalize (automatic, via `SessionEnd` hook)

Runs with a raised timeout (e.g. 30s) but does **only cheap, local**
work within budget: dedupes near-identical consecutive entries,
closes out the session marker. No LLM call here, since the budget is
tight and unreliable for anything slower.

### Safety net (via `PreCompact` hook)

Before Claude Code compacts a long session's context, forces one more
capture pass over whatever hasn't been captured yet, so nothing is
lost to compaction before the `Stop`-driven capture would have caught
it.

### Injection (automatic, via `SessionStart` hook)

On `startup`/`resume`/`clear`, the hook:
1. Looks up the current project's slug.
2. Reads the most recent N entries from `memory.jsonl` + the top of
   `rollup.md` + all of `global/patterns.md`.
3. Builds a short, prioritized `additionalContext` string (most
   recent/relevant first), hard-capped well under the 10,000-character
   limit so it never bloats a session.

### Manual commands (the `mem` skill)

Matched when John asks things like "ค้นความจำโปรเจกต์นี้",
"Claude จำอะไรเกี่ยวกับ Nyeta ได้บ้าง", or explicitly `/loci ...`:

- `search <query> [--all-projects]` — keyword/recency scoring over
  `memory.jsonl` (+ `rollup.md`), then hands the top candidates to
  Claude to give a direct answer instead of a raw dump.
- `list [project]` — recent entries, newest first.
- `stats` — entry counts, file sizes, oldest/newest entry, per
  project and global.
- `forget <id-or-pattern>` — remove matching entries.
- `compress [project]` — manually trigger the rollup described below
  (also runs automatically on a cadence).
- `global list` / `global promote <candidate-id>` / `global add <note>`
  — manage the cross-project patterns file directly.
- `status` — whether hooks are installed/enabled and when the project
  was last captured/injected.

### Compression / rollup

When a project's `memory.jsonl` passes a threshold (configurable;
default ~50 entries or 30 days), older entries get merged by a single
`claude -p` call into a few condensed paragraphs appended to
`rollup.md`, and those raw entries are removed from `memory.jsonl`.
Recent entries stay verbose; old ones become short, dated summaries —
same cadence principle as any log that would otherwise grow forever.

## Scope expansion — matching the real `claude-mem` more closely

John shared a screenshot of the actual `claude-mem` banner that appears
right after `cd`-ing into a project and running `claude` — a colored,
grouped timeline (by file, with status glyphs ○ / ● / ◆, a "Teammate"
marker for subagent-made entries, and a section for linked plan files),
plus a pointer line ("Access Claude-Mem Rules + Tools: ...") and a note
that the terminal view is a truncated preview while the model got the
fuller context. He asked to expand this plan to match that product
more closely, and to re-review before writing `plan.md`.

Pulling the real architecture (from `thedotmack/claude-mem`'s own docs)
changes several of the choices above:

- It does **not** spawn a fresh process per event. It runs a small
  **persistent background worker** (an HTTP service) that hook events
  report to; <cite index="30-1">its primary role is to process observations through the Claude Agent SDK independently from hook execution, which prevents timeout issues during the main application flow</cite>. This also resolves the "does the detached child survive" risk from the earlier review — there's nothing to detach, hooks just make a fast HTTP call to an already-running service.
- It captures via **`PostToolUse`**, not `Stop`: <cite index="32-1">the PostToolUse hook fires after every tool call (Read, Write, Edit, Bash, Glob, Grep, and all others). Raw tool output is sent to the worker service for processing</cite>.
- Session bookkeeping is its own hook: <cite index="32-1">the UserPromptSubmit hook creates or continues a session record and saves the user's prompt for later summarization</cite>.
- `Stop` is used for the end-of-turn write-up: <cite index="22-1">the Stop hook fires automatically and generates a structured session summary covering what was requested, investigated, learned, completed, and suggested next steps</cite>.
- Storage is a real database, not flat files: <cite index="25-1">a SQLite database stores sessions, observations</cite> (and summaries).
- `SessionStart` is exactly the "inject on open" behavior John wants, and it's explicitly a layered, size-bounded read, not a full dump: <cite index="22-2">it queries the database for recent observations in your project (default: 50), retrieves recent session summaries for context, displays observations in a chronological timeline with session markers, checks whether the most recent summary is newer than the most recent observation, and injects formatted context into Claude's initial context window</cite>.
- Recall during a conversation isn't a skill with typed commands — it's **MCP tools** Claude calls directly: <cite index="23-1">search to get an index of results, timeline to see what was happening around specific observations, get_observations to fetch full details only for filtered IDs</cite>, which <cite index="23-1">gives ~10x token savings by filtering before fetching full detail</cite>. Progressive disclosure, concretely: <cite index="32-2">Layer 2, timeline provides chronological context around a specific observation... Cost: 100-200 tokens per result</cite>, versus a raw full fetch.
- There's an opt-out for anything sensitive: <cite index="32-1">wrap any content in `<private>...</private>` tags to exclude it from storage entirely — stripping happens at the hook layer before data reaches the database</cite>.

**Decision**: adopt this shape instead of the flat-file version above.
Concretely:

1. **Worker service** (Node, long-running, started lazily by the first
   hook call if not already up, listening on localhost on a port we
   pick e.g. `47475`): owns all writes to the database and all
   `claude -p` calls (extraction + summarization + compression). Hooks
   only ever do a quick, fire-and-forget HTTP POST to it — this is why
   no hook needs to block or detach a child process.
2. **Storage**: SQLite at `~/.loci/memory.db`. Tables:
   `projects(id, slug, path, git_remote)`,
   `sessions(id, project_id, started_at, ended_at, summary)`,
   `observations(id, project_id, session_id, ts, file, kind, status,
   source, text, plan_ref)`. `kind` distinguishes a regular capture
   from a decision; `status` is `open` / `resolved`; `source` is
   `direct` or `teammate` (subagent-originated); `plan_ref` optionally
   points at a plan markdown file, mirroring the "Teammate" marker and
   plan-file grouping in the screenshot.
   Node's built-in `node:sqlite` module is the first choice (no native
   build step); fall back to `sql.js` (pure WebAssembly SQLite, also
   no native build) if the Node version on John's machine predates it.
3. **Hooks**: `UserPromptSubmit` (open/continue session record),
   `PostToolUse` (POST each tool-use to the worker), `Stop` (ask the
   worker for a structured session summary), `SessionStart` (query +
   render the banner below), `SessionEnd` (tell the worker to close
   the session record). All hook scripts are thin — they only make an
   HTTP call and format whatever comes back.
4. **MCP server**: a small local MCP server (part of the same plugin)
   exposing three tools, mirroring the real product's layers:
   `loci_search` (compact index, cheap), `loci_timeline` (context around
   one observation), `loci_get_observations` (full detail for specific
   IDs). Claude calls these directly mid-conversation — this replaces
   the earlier "skill with typed `/mem` commands" idea, since real
   tool calls are how Claude actually uses memory naturally, without
   John needing to phrase a command.
5. **A thin skill** stays, but only to (a) tell Claude *when and why*
   to use the MCP tools (equivalent to claude-mem's own rules file:
   <cite index="19-1">Access Claude-Mem Rules + Tools: ~/.claude-mem/RULES-AND-TOOLS.md</cite>
   → ours ships `~/.loci/RULES-AND-TOOLS.md`), and (b)
   give John a few human-typed utilities the MCP layer doesn't cover
   well: `/loci status`, `/loci forget <id>`, `/loci compress`.
6. **Privacy**: text wrapped in `<private>...</private>` is stripped
   by the `PostToolUse` hook before it's ever sent to the worker, same
   as the original.

### Self-healing (John asked: make sure it automates itself well, not just on a happy path)

The whole point is John never has to think about keeping this running.
Concretely:

- **Durable raw queue, not an in-memory one.** `PostToolUse` writes
  each (truncated) tool-use straight into a `raw_events` SQLite table
  before anything else happens — not just into worker memory. The
  debounce/batch logic (item 7 below) reads *uncompressed* rows from
  this table on its own schedule. If the worker crashes or the
  machine restarts mid-batch, nothing queued is lost — it's just
  picked up and compressed whenever the worker is next running.
- **Self-respawn, not just lazy first-start.** Every hook's "try
  `/health`, spawn-and-retry-once on failure" protocol (item 6 below)
  means a crashed worker is invisible to John: the very next hook
  event — not a manual restart — brings it back.
- **Survives a reboot with no extra setup.** Nothing here depends on
  registering an OS-level service (no systemd/launchd unit to install
  or keep in sync). Since the worker is always lazily spawned by the
  next hook call, a reboot just means "not running yet", which the
  same respawn path already handles — one less thing to install or
  maintain.
- **Schema migrations run themselves.** The worker checks a stored
  schema-version number against the one it expects on every start; if
  older, it runs its own migration before serving requests. Updating
  the plugin later (e.g. adding a column) never requires John to wipe
  or hand-edit the database.
- **Stale lock cleanup**, already decided above for `compress`, uses
  the same pattern anywhere else a lock file could otherwise strand
  the system after a crash.

This is the part of the plan the MVP should prove first, not bolt on
afterward — item 2 of the MVP below is written to land the durable
`raw_events` table and the respawn protocol together, before any
compression logic exists to depend on them.

### Startup banner (`SessionStart`)

Split the hook's two outputs by audience, which also matches what the
screenshot itself says ("[Terminal preview truncated. The model
received the full selected context; additional observations are not
shown here.]"):

- `hookSpecificOutput.additionalContext` → the fuller text Claude
  actually reasons over (recent observations + session summaries,
  still capped, just more generous than the banner).
- `systemMessage` → the human-facing banner printed to the terminal,
  intentionally shorter/prettier. This field is documented as
  "shown to the user", which is the mechanism for the visible part.

Banner content, grouped the same way as the screenshot — by file path,
a `General` bucket for non-file observations, and a bucket per linked
plan file — each row is `#id  HH:MM AM/PM  <glyph>  <one-line text>`:

```
Loci Anchor

Access Loci Rules + Tools: ~/.loci/RULES-AND-TOOLS.md

Nov 28, 2026

src/auth/session.ts
  #041  09:12 AM  ○  Switched auth from JWT to signed session cookies
  #042  09:15 AM  ●  Session cookie rollout verified against login flow

General
  #043  09:20 AM  ◆  Decided: always validate env vars at startup, not per-request

~/.claude/plans/auth-migration.md
  #044  09:22 AM  ⟡  Teammate: drafted rollout checklist for cookie migration
```

Glyphs: `○` open/unresolved observation, `●` resolved/concluding one,
`◆` an explicit decision, `⟡` a subagent ("teammate")-sourced entry —
exact glyph choice is cosmetic and can be tuned once John sees it
render for real; the taxonomy (open/resolved/decision, direct/teammate,
grouped by file/General/plan-file) is the part that matters and is
fixed here.

**Needs a quick spike before committing to this mechanism**: whether
`systemMessage` on `SessionStart` actually renders to the terminal the
way the screenshot shows (the official hooks doc confirms it's "shown
to the user" but doesn't show a worked example for this exact event).
First implementation step is a 10-line hook that only sets
`systemMessage` and confirms it appears, before building the real
banner renderer on top of it.

## Builder decisions (resolved after review)

A fresh-eyes review of this doc flagged five places a wrong guess
would matter. None need John's input — they're engineering calls, not
preference calls — so they're settled here:

1. **Heuristic + transcript format**: Claude Code's transcript is a
   JSONL file (one line per message/tool-call) at the path given in
   the hook's `transcript_path` input. The heuristic reads only lines
   after the stored cursor (see #4) and skips the capture call unless
   that slice contains at least one `Edit`/`Write`/`Bash`(non-trivial)
   tool call or the assistant's own text contains a decision-like cue
   ("decided", "switched to", "instead of", "changed the approach",
   etc. — a short keyword list, refined once real transcripts are
   seen). Verify the exact JSONL schema against a real transcript file
   during implementation before finalizing the parser.
2. **Detached background process**: use Node's
   `child_process.spawn(cmd, args, { detached: true, stdio: 'ignore' })`
   followed by `.unref()` — the standard idiom for a child that
   survives its parent's exit on Linux. If testing on John's machine
   shows it gets reaped anyway (sandboxed shells sometimes kill
   process groups), fall back to a tiny cron-style poller: the `Stop`
   hook just appends a "pending capture" marker (cheap, synchronous,
   <50ms) and a separate `SessionStart`/manual `/loci capture` pass
   processes any pending markers it finds. Try the simple path first;
   only add the poller if the simple path fails in practice.
3. **Concurrent sessions on the same project**: appends to
   `memory.jsonl` use `fs.appendFileSync`, which is atomic for
   single-line writes on POSIX — safe for concurrent captures.
   `compress`/rollup (which rewrites the file) first writes to a
   `.tmp` file then renames it over the original (atomic swap), and
   refuses to run if a `.compress.lock` file already exists and is
   less than a few minutes old (stale-lock cleanup after that).
4. **"Last capture" cursor**: a small `projects/<slug>/.cursor.json`
   file stores `{ "transcript_line": N, "session_id": "..." }`,
   updated only after a capture write succeeds. If a background
   process dies before updating it, the next `Stop` event just
   re-reads from the same cursor — captures might slightly overlap in
   rare crash cases, which is harmless (duplicate near-identical
   entries get merged at compress time), but never silently skips
   content.
5. **Model name for extraction/compression**: left as a `config.json`
   default to confirm against `claude -p --model` output during
   implementation (lowest-risk item, easy to fix post-install).

A second review (after the worker/SQLite/MCP expansion) flagged three
more, also settled here as builder calls:

6. **Worker start-up race**: a hook always tries a fast `GET /health`
   (≈300ms timeout) first. On success, proceed. On failure, check
   `~/.loci/worker.pid` — if that PID is alive, wait briefly
   and retry the health check once; if not, spawn the worker
   (detached) and write the new PID, then retry once. Two hooks racing
   to spawn is harmless: the loser's `listen()` fails on the
   already-bound port, it exits, and the winner's PID file stands.
7. **`claude -p` call cadence from the worker**: flush whatever's
   batched when either (a) 20 seconds pass with no new tool-use, or
   (b) 5 tool-uses have queued, or (c) a `SessionEnd`/`Stop` event asks
   for an explicit flush — whichever comes first. (c) guarantees a
   short session still gets captured instead of being lost to an
   idle debounce that never fires.
8. **Raw payload size into the worker**: `PostToolUse` truncates any
   single tool output to ~4,000 characters (head + tail) before
   POSTing, and the POST itself doesn't wait for the worker's response
   body — the hook fires the request and returns immediately either
   way, so a slow or momentarily busy worker can never make a tool
   call feel slower.

## What's left to the builder

- Exact Node.js module structure, CLI argument parsing, and tests.
- Exact wording of the extraction/compression prompts sent to `claude -p`.
- Exact slugging algorithm for project keys.
- Default values in `config.json` (thresholds, model name, injection
  character budget) — reasonable defaults, overridable by John later.
- Whether `claude -p` can read a transcript file path directly or
  needs its content piped in — verify against the current CLI during
  implementation; fall back to piping transcript text via stdin if not.

## MVP (one shipment — nothing deferred to a later phase)

John asked for everything in a single MVP rather than staged phases.
Build order still matters (each step below depends on the ones before
it actually working), but all of it ships together before he starts
using this day to day — there is no "v2" left to come back for:

1. **Spike**: a trivial `SessionStart` hook that only sets
   `systemMessage`, confirm it actually renders in the terminal.
   (De-risks the one open mechanism question before building on it.)
2. Worker service skeleton: self-respawn protocol (item 6 above),
   SQLite with all tables (`projects`, `sessions`, `observations`,
   `raw_events`), schema-version check/migration on boot, insert/fetch
   endpoints. Durability first — this is the self-healing foundation
   everything else sits on.
3. `UserPromptSubmit` hook → open/continue the session record.
4. `PostToolUse` hook → strip any `<private>...</private>` content,
   truncate to ~4,000 chars, then POST straight into `raw_events`
   (durable; no AI call yet).
5. Worker-side compression: reads un-compressed `raw_events` on the
   debounce/flush rule (item 7 above), produces structured
   `observations` rows — `kind`/`status`/`source` included, so
   subagent ("teammate") entries are tagged from day one, and any
   observation tied to a plan file records `plan_ref` from day one.
6. `SessionStart` hook → query worker, render the grouped banner
   (by file / `General` / plan-file, with the ○ / ● / ◆ / ⟡ glyphs)
   via `systemMessage`, inject the fuller text via `additionalContext`.
7. `Stop` hook → ask worker for a structured session summary, store it.
8. `SessionEnd` hook → tell the worker to flush immediately and close
   the session record (non-blocking, respects the short time budget).
9. All three MCP tools: `loci_search`, `loci_timeline`,
   `loci_get_observations` — the full progressive-disclosure layer, not
   just the first one.
10. The full `mem` skill: `/loci status`, `/loci forget <id>`,
    `/loci compress` (manual rollup/compaction of old observations into
    condensed history), plus `RULES-AND-TOOLS.md` telling Claude when
    to reach for the MCP tools.

Nothing is held back from this list — it's the whole thing John
approves, builds, and starts using at once.
