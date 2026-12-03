# P3 Dashboard (0.14.0)

**Spec:** `docs/superpowers/specs/2026-12-03-security-quality-retrieval-dashboard-design.md`

Global constraints: Node >= 22.13, no npm dependencies, test first, never use port 47475 or the real `~/.loci` for end-to-end runs, no push, do not touch the installed copy.

- [x] `/api/overview`, `/api/timeline`, `/api/graph`; pure `lib/graph.js`
- [x] viewer tabs: overview, memory (restore/resolve), timeline, graph; one file per tab
- [x] strict CSP and textContent only; Thai UI
- [x] version 0.14.0, README, browser check, merge
