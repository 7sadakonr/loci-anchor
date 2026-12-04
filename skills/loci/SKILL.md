---
name: loci
description: Use when you need to recall something from an earlier session or another conversation in this project — a past decision, why something was built a certain way, or what was already tried — before guessing from training data or re-deriving it from scratch.
---

# Loci — cross-session project memory

Loci Anchor runs quietly in the background: it captures what happens during
every session (file edits, decisions, open questions) and automatically
shows you an index of recent memory at the start of each new session:
the last session's summary and one title line per observation.

When a title bears on what you're doing, fetch its full text with
`loci_get_observations` before relying on it; a title is cut short.

Reach for search when the index isn't enough: the person
asks about something from further back than the banner covers, or asks a
question whose answer depends on project history you don't have in front
of you ("what did we decide about the auth approach?", "why is this
written this way?", "did we already try X?").

## The three tools, in order

1. **`loci_search(query)`** — always start here. It's a cheap
   lookup, by words and where the person set it up by meaning too, that returns a short, compact list of matching
   observations (id, file, a ~80-character snippet). Use it before
   answering any "what did we do/decide about X" question rather than
   guessing or re-deriving the answer.
2. **`loci_timeline(id)`** — once a search result looks relevant, call this
   on its `id` to see that observation plus its immediate neighbors in
   time. This is worth the extra tokens when the single snippet from
   search isn't enough context to answer confidently, or when *how* a
   decision unfolded matters as much as the decision itself.
3. **`loci_get_observations(ids)`** — fetch the full, untruncated text of
   specific observations once you know exactly which ones you need (from
   search or timeline results). Use this instead of guessing at details a
   snippet only hinted at.

All three read the current project's memory only, unless the person set
`LOCI_CROSS_PROJECT=1`, which adds an optional `projectSlug` argument.

Don't call `loci_timeline` or `loci_get_observations` speculatively before
`loci_search` — the progressive-disclosure order (search → timeline →
get_observations) exists to keep normal conversations cheap; only pay for
the next step once the previous one says it's worth it.

## Working habits

Habits under "How the user wants you to behave" in your context were approved by the person. Apply
them when relevant; the current request wins. Approving or editing habits is
the person's call: tell them the command, don't run it for them.

## Search words

Memories are written in the language the person writes in and tagged with Thai
and English keywords; older ones have no keywords. When the question is in
Thai, or a search finds little, put both Thai and English words in one query.

## Manual control

The person can type `loci find`, `loci show`, `loci edit`, `loci rm` and
other commands as a whole message (`loci` lists them). A hook answers those,
so you never see them and don't need to run them; they're the person's own
control over their memory. If asked to manage memory, tell the person which
command to type.

For the exact behavior, failure modes, and more detail on when each tool
earns its cost, see RULES-AND-TOOLS.md in this skill's folder.
