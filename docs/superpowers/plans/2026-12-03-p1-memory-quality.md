# P1 Memory quality (0.12.0)

**Spec:** `docs/superpowers/specs/2026-12-03-security-quality-retrieval-dashboard-design.md`

Global constraints: Node >= 22.13, no npm dependencies, test first, never use port 47475 or the real `~/.loci` for end-to-end runs, no push, do not touch the installed copy.

- [ ] schema v5, existing instructions backfilled as provenance 'user'
- [ ] `lib/score.js` used by /context
- [ ] `lib/similarity.js`: deterministic dedup, `loci dedupe`
- [ ] importance / duplicateOf / supersedes in the compress call, candidate ids only
- [ ] `loci restore`, `loci resolve`; superseded memories hidden
- [ ] version 0.12.0, README, end-to-end check, merge
