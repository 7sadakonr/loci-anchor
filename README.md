# Loci Anchor

Automatic cross-session, cross-project memory for [Claude Code](https://claude.com/claude-code) — free, local, and self-hosted. A drop-in alternative to the paid [`claude-mem`](https://github.com/thedotmack/claude-mem) product.

Loci Anchor runs quietly in the background while you work. It captures what happens during every session — file edits, decisions, open questions — and shows you a short banner of recent context at the start of each new session, so you (and Claude) don't have to re-derive or re-explain what was already decided.

## How it works

- **A local worker process** (plain Node.js, `node:sqlite`, zero npm dependencies) stores everything in a SQLite database at `~/.loci/memory.db`. It starts itself automatically the first time it's needed and keeps running in the background.
- **Five Claude Code hooks** (`SessionStart`, `UserPromptSubmit`, `PostToolUse`, `Stop`, `SessionEnd`) feed the worker what happens during a session, without ever blocking your turn — capture and summarization both happen asynchronously.
- **Compression** periodically runs a small `claude -p` call to turn raw captured events into short, tagged observations, so memory stays useful instead of growing into an unreadable log.
- **Three MCP tools** (`loci_search`, `loci_timeline`, `loci_get_observations`) let Claude look further back than the startup banner covers, only when it actually needs to.
- **A CLI** (`loci status` / `loci forget <id>` / `loci compress`) gives you manual control — check on the worker, delete a wrong or stale observation, or force an immediate summarization pass.

## Install

This is a Claude Code plugin. Point your plugin manager at this repository, or clone it and reference the local path — see Claude Code's own docs for exactly how your version loads a plugin.

Requires Node.js ≥ 22 (for the built-in `node:sqlite` module). No `npm install` needed — Loci Anchor has no runtime dependencies.

Once installed, it runs automatically. The first new session in any project creates `~/.loci/` and starts the worker; nothing else to configure.

## Manual commands

```
loci status              # is the worker up, when was this project last captured
loci forget <id>         # delete a specific observation
loci compress [project]  # force an immediate compression/summarization pass
```

## Development

```
node --test   # run the full test suite (zero external test dependencies)
```

## License

MIT
