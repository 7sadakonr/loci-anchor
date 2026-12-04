# Loci Anchor — rules and tools reference

This is the longer reference SKILL.md points to. Read it when you need more
than the one-page summary — e.g. you're unsure whether a tool call is worth
its cost, or something about the memory isn't behaving as expected.

## How memory gets created (you don't need to do this yourself)

Every session, hooks running in the background capture what happens:

- `UserPromptSubmit` opens the session record and captures what the person
  typed (cut and filtered), so standing instructions are remembered. While
  learning is switched on it also keeps a copy to learn habits from, deleted
  once summarized.
- `PostModelSwitch` records model changes while learning is on.
- `PostToolUse` logs tool calls (input and output) to a local worker
  process.
- The worker periodically compresses that raw activity into tagged
  **observations** — short, durable notes with a file, a kind
  (`capture`/`decision`/`instruction`), a status (`open`/`resolved`), and a
  source (`direct`/`teammate`).
- `Stop` asks the worker to write a short summary of the session.
- `SessionEnd` tells the worker the session closed; it then summarizes the
  session and, while learning is on, learns habits from it.
- `SessionStart` reads the current project's memory that is still in use. The
  person sees a short banner of recent notes grouped by status; you get
  approved habits and standing instructions in full, the latest session
  summary, and an index of up to 20 observations picked by score, one title
  line each, grouped by file.

Capture needs no tool call. Reading does: titles are cut short, so use the
tools below for full text and for anything older than the index.

## When a tool call is worth it

- **Routine question, the titles already answer it** → just answer, no tool
  call needed.
- **A title is relevant but cut short** → `loci_get_observations` on its id.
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

## Working habits

"How the user wants you to behave" at the top of your context lists habits the
person approved. Apply them when relevant; the current request always wins. A habit
about switching models is something to remind them of, not something you do.

## Searching in Thai or English

Memories are written in the language the person writes in and tagged with Thai
and English keywords. Search matches words; it also matches meaning only where
the person set up a local embedding model, so don't count on that. Memories from
older versions have no keywords, so when the question is in Thai or a search
finds little, put both Thai and English words in one `loci_search` query.

## Commands (for the person, not for you)

The person types these as a whole message, or picks them from the slash menu
(`/loci-anchor:find …`); a hook answers them and you never see them. In a terminal, run them as `node src/cli/loci.js …`.

- `loci` — lists the commands.
- `loci find <words>` / `loci memory` — search, or list the newest.
- `loci show <id>` / `loci edit <id> <text>` / `loci rm <id>…` — read,
  correct, or delete memories of the current project. The captured tool data
  a memory was summarized from stays in the database.
- `loci status` — whether the worker is reachable, what is pending, which
  changed instructions wait for the person, and what was set aside.
- `loci restore <id>` — put a replaced or repeated memory back in use.
- `loci resolve <id> new|old|both` — settle a changed instruction that waits
  on an older one; until then the older one applies.
- `loci dedupe` — set aside memories a newer one already says.
- `loci compress` — compress pending events now instead of waiting for the
  automatic run (20 events, or 5 minutes without one).
- `loci reindex` — add search keywords to old memories (uses Claude quota).
- `loci learn on|off`, `loci prefs`, `loci add`, `loci ok p3`, `loci no p3` —
  working habits. Only the person approves them; never run these through
  Bash or the local API on their behalf.

You can't run these by writing them in a reply. If the person asks you to
manage memory, tell them which command to type.

## Failure modes you might notice

- **No banner / empty context on a brand-new project** — expected. There's
  nothing captured yet; it'll start filling in after this session.
- **Banner missing or memory seems stale** — the local worker process may
  be unreachable (crashed, port blocked). Hooks degrade silently in this
  case rather than breaking your session — you just won't see a banner.
  Typing `loci status` tells the person whether this is
  happening.
- **A tool call to `loci_search`/`loci_timeline`/`loci_get_observations`
  errors or returns nothing** — the worker may be down. Don't retry in a
  loop; just answer from what you otherwise know and mention that recall
  wasn't available if it matters to the answer.
