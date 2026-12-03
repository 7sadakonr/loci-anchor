# P2 Retrieval (0.13.0)

**Spec:** `docs/superpowers/specs/2026-12-03-security-quality-retrieval-dashboard-design.md`

Global constraints: Node >= 22.13, no npm dependencies, test first, never use port 47475 or the real `~/.loci` for end-to-end runs, no push, do not touch the installed copy.

- [ ] schema v6: FTS5 trigram table with triggers, embeddings table
- [ ] `lib/retrieval.js`: reciprocal rank fusion; shared by /search and /api/observations
- [ ] `lib/embeddings.js`: optional loopback Ollama, background backfill, 1.5 s timeout
- [ ] Thai/English evaluation set no worse than the current ranking
- [ ] version 0.13.0, README, end-to-end check, merge
