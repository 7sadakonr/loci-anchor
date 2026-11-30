# Loci Anchor

Automatic cross-session, cross-project memory for [Claude Code](https://claude.com/claude-code) — local and self-hosted.

Loci Anchor runs quietly in the background while you work. It captures what happens during every session — file edits, decisions, open questions — and shows you a short banner of recent context at the start of each new session, so you (and Claude) don't have to re-derive or re-explain what was already decided.

## How it works

- **A local worker process** (plain Node.js, `node:sqlite`, zero npm dependencies) stores everything in a SQLite database at `~/.loci/memory.db`. It starts itself automatically the first time it's needed and keeps running in the background.
- **Five Claude Code hooks** (`SessionStart`, `UserPromptSubmit`, `PostToolUse`, `Stop`, `SessionEnd`) feed the worker what happens during a session, without ever blocking your turn — capture and summarization both happen asynchronously.
- **Compression** periodically runs a small `claude -p` call to turn raw captured events into short, tagged observations, so memory stays useful instead of growing into an unreadable log.
- **Three MCP tools** (`loci_search`, `loci_timeline`, `loci_get_observations`) let Claude look further back than the startup banner covers, only when it actually needs to.
- **A CLI** (`loci status` / `loci forget <id>` / `loci compress`) gives you manual control — check on the worker, delete a wrong or stale observation, or force an immediate summarization pass.

## Session banner

Each new session starts with a short overview: the next step from your last session, then memory grouped by status, one line per note.

```
⚓ Loci Anchor · my-app
  Nov 28, 2026 · 1 decision · 2 open · 1 done

  → Next from last session
    Add refresh-token rotation, then run the auth tests.

  ◆ Decisions
    #12   auth.ts › Use JWT instead of server-side session cookies.

  ○ Open
    #11   auth.ts › Refresh tokens are not rotated yet.
    #10   Auth tests have not been run since the change.

  ● Done
    #9    login.ts › Fixed the redirect loop after sign-in.

  Guide: ~/.loci/RULES-AND-TOOLS.md
```

Claude receives the full text of the notes, not the shortened lines, up to about 10,000 characters in total. Older notes beyond that are left to search.

## Requirements

- Claude Code, with the `claude` command on your `PATH`
- Node.js ≥ 22.13 (for the built-in `node:sqlite` module). No `npm install` needed — there are no runtime dependencies.

Tested on macOS.

## Install

Read [Before you install](#before-you-install) first, then run:

```
claude plugin install loci-anchor --marketplace 7sadakonr/loci-anchor
```

If your Claude Code version does not accept `--marketplace`, run these two commands instead:

```
claude plugin marketplace add 7sadakonr/loci-anchor
claude plugin install loci-anchor@loci-anchor
```

Start a new Claude Code session. The plugin creates `~/.loci/` and starts the worker by itself; there is nothing else to configure.

## Before you install

- **It uses your Claude quota.** The worker runs `claude -p` after 5 captured tool events or 20 seconds of idle time, and again at the end of each turn to summarize the session.
- **It stores what your tools see.** Input and output of every tool call, in every project, including MCP connectors such as email or drive, goes into `~/.loci/memory.db` without encryption. Long payloads are truncated. Text inside `<private>...</private>` tags is removed.
- **The local API has no authentication.** The worker listens on `127.0.0.1:47475` only, but any process on your machine can read and write memory. Read requests do not check the `Host` header, so a malicious web page could reach them through DNS rebinding.
- **Prompt injection is possible.** Captured tool output is passed to `claude -p` and the results are shown to later sessions. Untrusted content could influence both.

## Check that it works

Use Claude Code for a few tool calls, wait about a minute, then run `status` (see below). Errors are logged in `~/.loci/logs/`.

## Manual commands

The `loci` command is not added to your `PATH`. Run it from a clone of this repository, or `npm link` inside the clone to get `loci` globally.

```
node src/cli/loci.js status       # is the worker up, last capture time, pending events
node src/cli/loci.js forget <id>  # delete a specific observation (the captured tool data stays)
node src/cli/loci.js compress     # compress pending events for the project in the current directory
```

## Update

```
claude plugin marketplace update loci-anchor
claude plugin update loci-anchor@loci-anchor
```

Start a new session. It replaces the old worker by itself.

## Uninstall

```
claude plugin uninstall loci-anchor@loci-anchor
kill "$(cat ~/.loci/worker.pid)"   # stop the running worker
rm -rf ~/.loci                     # optional: permanently delete all stored memory
```

## Development

```
node --test   # run the full test suite (zero external test dependencies)
```

## License

MIT
