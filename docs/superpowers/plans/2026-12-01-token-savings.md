# Cheaper Background Model Calls Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Loci 0.5.0 uses far fewer tokens for its background `claude -p` work, by making each call smaller and making fewer of them.

**Architecture:** `runClaude` strips everything a text-processing call does not need. The existing `FlushScheduler` gets configurable limits and a second instance that debounces session summaries; closing a session summarizes at once.

**Tech Stack:** Node.js >= 22.13, `node:test`, `node:sqlite`, no npm dependencies.

**Spec:** `docs/superpowers/specs/2026-12-01-token-savings-design.md`

## Global Constraints

- No npm dependencies. No database schema change.
- Call flags: `-p --safe-mode --tools "" --strict-mcp-config --disable-slash-commands --no-session-persistence --model <LOCI_MODEL or haiku> --system-prompt <one line>`. Never `--bare`.
- Model call timeout: 90 000 ms.
- Compression flushes at 20 events or 300 000 ms idle. Summaries run after 300 000 ms idle, or at once on session close.
- Every child keeps `LOCI_INTERNAL=1`.
- Tests never run the real `claude`: every test that can reach a model call injects `runClaude` or `execFile`.
- Do not change injected chat context, event payload truncation, or habit-learning timing.
- Do not install over the running copy, push, or open a PR without asking.

## Review Focus

- An older `claude` CLI rejects a new flag: the call still succeeds with plain `-p` (Task 2).
- `LOCI_MODEL` is set but empty: `haiku` is used (Task 2).
- Session closes while its idle summary is already running: one model call, not two (Task 4).
- A summary fails, then the session closes with nothing new: it is tried again (Task 4).
- Close for an unknown session id: 204 and no model call (Task 4).

---

### Task 1: Try the new flags against the real CLI (gate)

**Files:**
- Create (scratchpad only, not committed): `spike.mjs`

- [ ] **Step 1: Write the script.** Open `~/.loci/memory.db` read-only. Copy the raw events of 3 sessions (at least one with Thai text, one with a full batch) into an in-memory DB from `openDatabase(':memory:')`, and capture the compression prompts by calling `compressProject` with a `runClaude` that records its argument and returns `{"observations":[]}`. Build one summary prompt the same way through `/session/summarize`'s observation format.
- [ ] **Step 2: Run each prompt three ways**, cwd `~/.loci`, `LOCI_INTERNAL=1`, `--output-format json`: (a) `-p --no-session-persistence`, (b) the new flags with `--model sonnet`, (c) the new flags with `--model haiku`. This spends a little quota (12 calls).
- [ ] **Step 3: Print per run** input + cache tokens, output tokens, duration, whether `extractJson` yields an `observations` list, observation count, whether keywords contain Thai, and for the summary whether it has `Next`.
- [ ] **Step 4: Decide.** Pass if (c) uses under 15% of (a)'s input tokens per call, every reply is usable, Thai keywords are present, and every call ends under 60 s. Check output tokens for hidden thinking; if it dominates, report it. If anything fails, stop and report to the user before Task 2.

---

### Task 2: Slim `runClaude`

**Files:**
- Modify: `src/worker/claude-cli.js`
- Modify: `src/worker/learn.js` (the `runClaude` call in `learn`)
- Test: `test/worker/claude-cli.test.js`

**Interfaces:**
- Produces: `runClaude(prompt: string, deps?: { execFile?, env? }): Promise<string>`. `env` defaults to `process.env`. `deps.args` is removed.

- [ ] **Step 1: Write the failing tests.** Replace the `['-p']` assertion and add:

```js
// default call
assert.deepStrictEqual(capturedArgs.slice(0, -1), [
  '-p', '--safe-mode', '--tools', '', '--strict-mcp-config', '--disable-slash-commands',
  '--no-session-persistence', '--model', 'haiku', '--system-prompt',
]);
assert.ok(capturedArgs.at(-1).length > 0 && !capturedArgs.at(-1).includes('\n'));
assert.strictEqual(capturedOpts.timeout, 90_000);
```

  - `runClaude uses LOCI_MODEL when set`: `env: { LOCI_MODEL: 'sonnet' }` gives `'sonnet'` after `'--model'`.
  - `runClaude falls back to haiku when LOCI_MODEL is empty`: `env: { LOCI_MODEL: '' }` gives `'haiku'`.
  - `runClaude retries with plain -p when the CLI rejects an option`: fake calls back first with an error and stderr `error: unknown option '--safe-mode'`, then `'ok'`. Result `'ok'`, second args `['-p']`, the prompt written to both children, `LOCI_INTERNAL` still `'1'`.
  - `runClaude does not retry other failures`: the existing timeout case, called exactly once.

- [ ] **Step 2: Run** `node --test test/worker/claude-cli.test.js`. Expected: new tests FAIL.
- [ ] **Step 3: Implement.** System prompt: `You are a text-processing step. Follow the instructions in the message and reply with only what it asks for.` Detect the old CLI by `/unknown option/i` in stderr; retry once. The child env is `{ ...env, LOCI_INTERNAL: '1' }`. In `learn.js` drop the second argument of `runClaude`. If Task 1 showed that a flag must change, use the spike's result and update the spec.
- [ ] **Step 4: Run** `node --test`. Expected: all PASS.
- [ ] **Step 5: Commit** `feat: run background model calls with a minimal setup`

---

### Task 3: Flush less often

**Files:**
- Modify: `src/worker/flush-scheduler.js`
- Modify: `src/worker/compress.js` (comment on batch size and timeout only)
- Test: `test/worker/flush-scheduler.test.js`

**Interfaces:**
- Produces: `new FlushScheduler(onFlush, { idleMs = 300_000, maxEvents = 20 } = {})`; existing `recordEvent(id)`, `forceFlush(id)`; new `cancel(id): void` that drops the timer and count without flushing.

- [ ] **Step 1: Write the failing tests** (mock `setTimeout`):
  - 19 events flush nothing, the 20th flushes `[1]`.
  - One event: nothing after `tick(299_999)`, `[1]` after one more ms.
  - A second event at 200 000 ms restarts the wait.
  - `{ idleMs: 1000, maxEvents: Infinity }`: 100 events flush nothing until `tick(1000)`, then once.
  - `cancel(1)` then `tick(300_000)` flushes nothing.
  - `forceFlush` then `tick(300_000)` flushes exactly once.
- [ ] **Step 2: Run** `node --test test/worker/flush-scheduler.test.js`. Expected: FAIL.
- [ ] **Step 3: Implement** the options and `cancel`.
- [ ] **Step 4: Run** `node --test`. Expected: all PASS.
- [ ] **Step 5: Commit** `feat: compress captured events in larger, rarer batches`

---

### Task 4: Summarize when a session goes quiet or closes

**Files:**
- Modify: `src/worker/routes/summarize.js`, `src/worker/routes/close.js`, `src/worker/server.js`
- Modify: `src/hooks/session-end.js` (doc comment only: summarizing now happens in the worker on close)
- Test: `test/worker/routes/summarize.test.js`, `test/worker/routes/close.test.js`

**Interfaces:**
- Consumes: `FlushScheduler` and `cancel` from Task 3.
- Produces: `summarizeSession(db, sessionId: string, deps?: { runClaude?, logFailure? }): Promise<void>` exported from `routes/summarize.js`; never rejects. Route ctx field `summaryScheduler?: FlushScheduler`, keyed by session id.

- [ ] **Step 1: Write the failing tests.**
  - summarize: with a `summaryScheduler` in ctx, two POSTs answer 202, make 0 model calls, and call `recordEvent('s1')` twice. Without one, existing tests stay as they are.
  - summarize: `summarizeSession` twice with unchanged observations calls the model once; after an observation's text is updated, a third run calls it again.
  - summarize: two concurrent `summarizeSession` calls make one model call.
  - summarize: a first run that throws, then a second run with the same observations, calls the model again and stores the summary.
  - close: with learning off, `/session/close` answers 204 without waiting, calls `summaryScheduler.cancel('s1')`, and after `backgroundTasks` the summary is stored.
  - close: pending raw events of that session are compressed before summarizing.
  - close: unknown session id answers 204 with 0 model calls.
  - close: with learning on, the summary calls come before the learning call.
- [ ] **Step 2: Run** `node --test test/worker/routes`. Expected: new tests FAIL.
- [ ] **Step 3: Implement.**
  - `summarizeSession`: queue per db and session (same pattern as `compressProject`'s lock), compress the project, build the prompt, skip if it equals the last successfully summarized prompt (in memory, `WeakMap` keyed by db), keep the old summary on failure or empty reply.
  - summarize route: 404 as now, answer 202, then `summaryScheduler.recordEvent(sessionId)`, or run at once when there is none (pushing to `backgroundTasks`).
  - close route: after the 204, cancel the timer, then one background task: `summarizeSession` (only for a known session), then `learnFromSignals` if learning is on.
  - `startServer`: create `summaryScheduler` with `{ maxEvents: Infinity }` calling `summarizeSession`, and add it to the ctx.
- [ ] **Step 4: Run** `node --test`. Expected: all PASS. If another test now reaches a model call through close, give it a fake `runClaude`.
- [ ] **Step 5: Commit** `feat: summarize sessions when they go quiet or close`

---

### Task 5: Docs, version, end-to-end check

**Files:**
- Modify: `README.md` ("It uses your Claude quota" bullet), `package.json`, `.claude-plugin/plugin.json`

- [ ] **Step 1: README bullet** says: runs `claude -p` after 20 captured tool events or 5 minutes idle; summarizes a session after 5 minutes idle or when it closes; uses Haiku with tools, plugins and MCP off; `LOCI_MODEL` changes the model (takes effect when the worker restarts); new memories can take about 5 minutes to become searchable; `loci compress` does it now; `loci reindex` and `loci edit` call it too. Check the learning section still reads correctly.
- [ ] **Step 2: Set both versions** to `0.5.0`.
- [ ] **Step 3: Run** `node --test` and `claude plugin validate .`. Expected: all tests pass, validation passes.
- [ ] **Step 4: End to end, isolated.** Scratchpad script: `startServer` on port 47999 with a `VACUUM INTO` copy of `memory.db` and `HOME` pointed at a scratch directory only if authentication still works, otherwise real `HOME` with explicit DB path. Post `/session/open` and 20 events: new observations appear. Post `/session/close`: summary stored. Close again: no further model call (count calls in a wrapper). Real model calls, a little quota.
- [ ] **Step 5: Commit** `feat: release cheaper background calls (0.5.0)`
- [ ] **Step 6: Report** the measured before/after tokens from Task 1 and ask about install, push and PR.
