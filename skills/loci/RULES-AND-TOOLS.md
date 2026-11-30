# Loci Anchor — rules and tools reference

This is the longer reference SKILL.md points to. Read it when you need more
than the one-page summary — e.g. you're unsure whether a tool call is worth
its cost, or something about the memory isn't behaving as expected.

## How memory gets created (you don't need to do this yourself)

Every session, hooks running in the background capture what happens:

- `UserPromptSubmit` opens the session record (prompt text is not stored).
- `PostToolUse` logs tool calls (input and output) to a local worker
  process.
- The worker periodically compresses that raw activity into tagged
  **observations** — short, durable notes with a file, a kind
  (`capture`/`decision`), a status (`open`/`resolved`), and a source
  (`direct`/`teammate`).
- `Stop` asks the worker to write a short summary of the session.
- `SessionStart` reads the 50 most recent observations for the current
  project. The person sees a short banner grouped by status; you get each
  observation in full, grouped by file, so you start each session already
  knowing what happened last time.

None of this requires you to call a tool — it already happened by the
time you see the banner. The tools below are for recall *beyond* what the
banner shows.

## When a tool call is worth it

- **Routine question, banner already covers it** → just answer, no tool
  call needed.
- **"What did we decide/do about X?" and the banner doesn't mention X** →
  call `loci_search` first. This is cheap (a compact index, not full
  text) and usually enough to answer or to know where to look next.
- **The search snippet is ambiguous, or you need to know what happened
  right before/after a decision** → call `loci_timeline(id)` on the most
  relevant search result. Worth the extra tokens when sequence or
  surrounding context changes the answer.
- **You know exactly which observation(s) you need the full text of** →
  call `loci_get_observations(ids)`. Skip straight here only when you
  already have specific ids (e.g. from a prior search/timeline call in
  the same conversation) — don't guess ids.

Don't call these tools for questions that have nothing to do with this
project's history (general coding questions, one-off requests with no
"did we already..." framing).

## Manual commands (for the person, not for you)

Run from a terminal in the project directory:

- `loci status` — shows whether the worker is reachable, when it last
  captured something, and how many raw events are still pending
  compression.
- `loci forget <id>` — permanently deletes one observation by id (e.g.
  after `loci_search` surfaced something wrong or outdated). The captured
  tool data it was summarized from stays in the database.
- `loci compress` — forces an immediate compression pass for the current
  project instead of waiting for the automatic debounce (20s idle, 5
  queued events, or session end — whichever comes first).

You don't need to run these unless the person explicitly asks you to;
they're the person's own manual override, the same role the `forget` and
`compress` commands play in the paid `claude-mem` product.

## Failure modes you might notice

- **No banner / empty context on a brand-new project** — expected. There's
  nothing captured yet; it'll start filling in after this session.
- **Banner missing or memory seems stale** — the local worker process may
  be unreachable (crashed, port blocked). Hooks degrade silently in this
  case rather than breaking your session — you just won't see a banner.
  `loci status` from a terminal tells the person whether this is
  happening.
- **A tool call to `loci_search`/`loci_timeline`/`loci_get_observations`
  errors or returns nothing** — the worker may be down. Don't retry in a
  loop; just answer from what you otherwise know and mention that recall
  wasn't available if it matters to the answer.
