# Loci Anchor

Automatic cross-session, cross-project memory for [Claude Code](https://claude.com/claude-code) — local and self-hosted.

Loci Anchor runs quietly in the background while you work. It captures what happens during every session — file edits, decisions, open questions — and shows you a short banner of recent context at the start of each new session, so you (and Claude) don't have to re-derive or re-explain what was already decided.

<p align="center">
  <img src="docs/images/ui-memory-0.14.2.png" alt="The Loci web page: a project&#39;s memory totals, new memories per day, a conflict waiting for a decision and the next step from the last session" width="720">
</p>

<p align="center"><em>The web page, opened with <code>loci ui</code>. The screenshots in this README use made-up demo data.</em></p>

## How it works

- **A local worker process** (plain Node.js, `node:sqlite`, zero npm dependencies) stores everything in a SQLite database at `~/.loci/memory.db`. It starts itself automatically the first time it's needed and keeps running in the background.
- **Six Claude Code hooks** (`SessionStart`, `UserPromptSubmit`, `PostToolUse`, `PostModelSwitch`, `Stop`, `SessionEnd`) feed the worker what happens during a session, without ever blocking your turn — capture and summarization both happen asynchronously.
- **Compression** periodically runs a small `claude -p` call to turn raw captured events into short, tagged observations, so memory stays useful instead of growing into an unreadable log.
- **Three MCP tools** (`loci_search`, `loci_timeline`, `loci_get_observations`) let Claude look further back than the startup banner covers, only when it actually needs to.
- **Chat commands** (`loci find`, `loci show`, `loci edit`, `loci rm` and more) let you search and manage memory yourself without spending tokens.
- **Habits** (optional, off by default) are rules for how Claude takes your direction and answers you, learned from your messages and used only after you approve them.

## Session banner

Each new session starts with a short overview: the next step from your last session, then memory grouped by status, one line per note. It is also shown when you resume or `/clear` a session, but not after a compaction, where only Claude is given the context again.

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

  Type /loci for commands
  Guide: ~/.loci/RULES-AND-TOOLS.md
```

Claude receives an index of up to 20 notes, one title line each, plus the latest session summary, about 3,000 characters in total. Standing instructions and approved habits are given in full. Claude fetches a note's full text when it needs it, and older notes are left to search.

## Requirements

- Claude Code, with the `claude` command on your `PATH`
- Node.js ≥ 22.13 (for the built-in `node:sqlite` module). No `npm install` needed — there are no runtime dependencies.
- git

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

`npx skills add` does not install Loci. It copies only the `loci` skill, without the hooks, the MCP server or the worker, so nothing is remembered.

Start a new Claude Code session. The plugin creates `~/.loci/` and starts the worker by itself; there is nothing else to configure.

## Before you install

- **It uses your Claude quota.** The worker runs `claude -p` after 20 captured tool events or 5 minutes without one, and summarizes a session after 5 quiet minutes or when it closes. `loci reindex` and `loci edit` call it too. These calls use Haiku with tools, plugins, skills and MCP servers switched off; to use another model, see [Choosing the model](#choosing-the-model). A Claude Code too old for those switches still works, but its calls load everything and cost far more tokens; `~/.loci/logs/worker.log` says so, and updating fixes it.
- **New memories are not instant.** They can take about 5 minutes to become searchable, and a session started right after another may not show the latest summary yet. `loci compress` turns pending events into memories at once.
- **It stores what your tools see.** Input and output of every tool call, in every project, including MCP connectors such as email or drive, goes into `~/.loci/memory.db` without encryption. Long payloads are truncated (results of read-only tools such as Read and WebFetch to a short excerpt), Loci's own tools and browser screenshot actions are not stored, base64 data such as screenshots is replaced with `[binary]`, and the whole-file copies Edit and Write return are dropped. Text inside `<private>...</private>` tags is removed.
- **It also stores what you type.** Each message you send (cut at 1,000 characters; automatic messages, pasted blocks and `<private>` blocks left out, and strings that look like keys or passwords redacted, best effort) is captured like a tool call, with no switch needed, and summarized with the rest. A standing instruction such as "from now on write PRs in Thai" becomes a memory of its own and is shown at the top of every new session in that project, even after `/clear`. `loci rm <id>` deletes it. `loci …` commands are never captured.
- **Memory stays behind a token.** The worker listens on `127.0.0.1:47475` only (`LOCI_PORT` changes the port), answers only when the `Host` header is a loopback name, and asks for the token in `~/.loci/token` on every request that reads or writes memory. `~/.loci` and the database are readable only by your user. That stops web pages and other accounts, not programs running as you, including commands Claude runs.
- **Learning stores what you type, if you turn it on.** See [Learning your working style](#learning-your-working-style).
- **Prompt injection is still possible.** Captured tool output is passed to `claude -p` and the results are shown to later sessions. Loci marks events and memories as records rather than instructions, and keeps a standing instruction only when it can quote words you typed, but untrusted content can still influence what is remembered.

## Commands

Type `/loci` in Claude Code to pick a command from the menu, such as `/loci-find`. These `/loci-…` commands also run [while Claude is working](#while-claude-is-working). You can also type a command as your whole message, with or without the slash (`loci find login`, `/loci find login`). The plugin answers it; the message never reaches Claude. `/loci` followed by anything else, such as a question, goes to the `loci` skill.

| Command | What it does |
|---|---|
| `loci` | List the commands |
| `loci find <words>` | Search this project's memory, in Thai or English |
| `loci memory` | The 20 newest memories |
| `loci show <id>` | Full text and details |
| `loci edit <id> <text>` | Replace the text |
| `loci rm <id> [<id>…]` | Delete memories of this project |
| `loci restore <id>` | Put a replaced or repeated memory back in use |
| `loci resolve <id> new\|old\|both` | Settle a changed instruction that waits for you |
| `loci dedupe` | Set aside memories a newer one already says |
| `loci status` | Worker, pending events, decisions waiting for you, what was set aside |
| `loci compress` | Turn pending events into memories now |
| `loci reindex` | Add search keywords to old memories |
| `loci ui` | Open [the web page](#the-web-page) on the current project, with a one-time sign-in link |
| `loci help` | This list of commands |
| `loci prefs` | How Claude should behave, and each habit's status |
| `loci add <text>` | Add a habit yourself |
| `loci ok <p…>` / `loci no <p…>` | Approve, or reject so it is not proposed again |
| `loci learn on` / `off` | Switch learning on or off |

Habit ids start with `p` (`p3`). `show`, `edit` and `rm` work on them too.

A message that does not match a command exactly, such as `loci show me how it works`, goes to Claude as usual.

The result of a `/loci` command is drawn under a `⚓ Loci Anchor` header and marked as for you alone (see below for commands typed during a turn). This uses a Claude Code mod, tested on Claude Code 2.1.336; older versions have not been tested. Typed without the slash (`loci ui`), the same result appears inside Claude Code's `UserPromptSubmit operation blocked by hook` notice.

### While Claude is working

Every menu command (`/loci-status`, `/loci-find …`, `/loci-ui` and the rest) runs at once, without waiting for the turn to end. `loci status` without the slash, and `/loci status`, still wait.

A result shown during a turn may be read by the model, and so cost tokens: Claude Code does not promise to keep it out. For that reason, while Claude is working `/loci-ui` leaves the sign-in link out of its answer once it has started your browser; while Claude is idle it shows the link, as `loci ui` does.

The menu commands are registered by the mod, so where the mod is not loaded they do not exist. Type `loci …` without the slash there, or run `node <plugin folder>/src/cli/loci.js …` in a second terminal. Before 0.16.0 the menu commands were named `/loci-anchor:…`.

Deleting a memory does not delete the captured tool data it was summarized from.

## Keeping memory tidy

- A new memory that repeats an older one word for word is not stored twice. One that nearly repeats it replaces it.
- When the background call finds that a decision or a result overturns an earlier memory, the earlier one is set aside. Each call is shown up to 8 earlier memories for this, a few hundred extra tokens.
- A changed standing instruction is never applied by itself. The old one stays in force and the session banner says a decision is waiting; `loci resolve <id> new|old|both` settles it. Restoring an instruction that was replaced or turned down asks the same question again, so two instructions you chose between are not both put in force without your saying so.
- Nothing is deleted. Set-aside memories stay out of context and search; `loci status` counts them and `loci restore <id>` puts one back. `loci dedupe` applies the repeat check to memories already stored (a repeat you restore is set aside again by the next `loci dedupe`).
- The index at the start of a session holds the memories that score highest on kind, importance, open status, how often they are read or repeated, and age. Standing instructions do not age.

## Searching

Memories are written in the language you write in and tagged with English and Thai keywords, so either of those finds them. Memories saved by earlier versions stay in English and are not translated. Search in languages written without spaces (Japanese, Chinese) is approximate. Memories saved by version 0.2.x have no keywords until you run `loci reindex` once.

Results that cover more of your words come first, and among those the memories holding the rarer ones (a SQLite full-text index). Words shorter than three characters still match, but do not count towards rarity.

### Searching by meaning (optional)

If [Ollama](https://ollama.com) runs on this machine with an embedding model, Loci also finds memories that say the same thing in other words. Nothing is downloaded for you:

```
ollama pull bge-m3
```

The worker then indexes your memories in the background and `loci status` shows how far it got. Without Ollama or the model, or when it takes more than 1.5 seconds to answer, search is by words alone.

| Setting | Default |
|---|---|
| `LOCI_EMBED_MODEL` | `bge-m3` |
| `LOCI_OLLAMA_URL` | `http://127.0.0.1:11434` (addresses on other machines are refused) |

Set them like `LOCI_MODEL` below. The text and file path of your memories, and your search words, are sent to whatever program answers at that address.

## The web page

`loci ui` opens a page served by your local worker, in English. It follows your system's light or dark setting until you choose Light or Dark in Settings; the browser remembers the choice. The link signs that browser in once and cannot be used again; the browser then stays signed in.

The page opens on the project of the folder you typed the command in. Each tab keeps its own project, also across a reload, so you can have one open for each project you are working in. A folder with nothing remembered yet shows the most recent project and says so.

The page keeps itself current: it asks the worker every 4 seconds and reads again what changed, but not while you are editing a memory or a delete button waits for its second press. The browser tab is named after the Claude Code session `loci ui` was typed in, or after the project when that session has no name yet.

The sidebar lists projects: repositories by name, then other folders as they sit on disk, with scratch workspaces folded away. Two buttons beside the name open Claude's habits, which every project shares (Habits, with the number waiting for you), and Settings (the gear). A new suggestion is announced on the page and counted in the tab name; Settings can turn that off or add desktop notifications, which work while a Loci tab is open. A project has two tabs; the habits page has none, and no project is marked while it is open.

| Page | What you see |
|---|---|
| Memory | Totals, new memories per day over the last 30 days, instructions waiting for you, the next step left by the last session, then every memory as a searchable list or as a graph. Open a memory to read, edit or delete it, restore a set-aside one, or settle a changed instruction |
| History | One entry per session, newest first, with its summary; its memories are folded underneath, and one that was replaced, repeated or contradicted shows its chain |
| Claude's habits (Habits button) | Suggestions waiting for you come first. Write a habit yourself; edit, approve, reject or delete habits. Only the first 10 in use are given to Claude, and the others are marked |
| Settings (gear button) | Theme, learning on or off, notifications for new suggestions, and the model for background calls (Haiku or Sonnet) |

The graph shows up to 30 points: memories, and the files several of them mention, linked where one replaced, repeats or contradicts another. A memory tied to nothing is left off; the list has all of them. Select a point to read it. On a narrow screen it scrolls sideways.

<p align="center">
  <img src="docs/images/ui-graph-0.14.2.png" alt="The graph view: memories grouped around the files they mention, with arrows for replaced ones and a dashed line for a conflict" width="720">
</p>

<p align="center">
  <img src="docs/images/ui-history-0.14.2.png" alt="The History tab: one entry per session with its summary, newest first" width="720">
</p>

<p align="center">
  <img src="docs/images/ui-habits-0.14.2.png" alt="The habits page: one habit waiting for approval and two in use" width="720">
</p>

<p align="center">
  <img src="docs/images/ui-settings-0.14.2.png" alt="The settings page: theme, learning, notifications for new suggestions and the background model" width="720">
</p>

### Deleting a project

The button next to the project name, pressed twice, deletes that project's memories, sessions and captured events. This cannot be undone. Habits are shared by every project and stay. A session still open in that folder creates the project again.

## Which project a memory belongs to

A repository with a remote is one project, named after the remote. A git repository without one is named after its top folder. Any other folder is named after itself; changing into a subfolder during a session does not start a new project.

## Learning your working style

Off by default. Turn it on in Settings on the web page, or with `loci learn on`. You can also write a habit yourself, on the Claude's habits page or with `loci add <text>`; it is in use at once.

While it is on, Loci stores each message you type (cut at 1,000 characters), the permission mode, and model changes. Automatic messages, pasted blocks, `<private>` blocks, and strings that look like keys or passwords are left out; this filtering is best effort. When a session with at least 3 messages ends, `claude -p` turns it into proposed rules of two kinds and the stored messages are deleted: how you direct Claude (planning, approval, checks, when to commit or push) and how Claude should reply and report. Matters of one project, such as its design or features, are left out, though the model that sorts them can get it wrong; you decide on each suggestion. Messages that could not be summarized are deleted after 7 days.

A suggestion waits on the habits page from the first session it is seen in. Once seen in 2 sessions, or in 1 when you stated it as a standing instruction, it also appears in the session banner. Up to 10 approved habits are given to Claude at the start of every session, in every project. Claude is told that your current request takes priority. A habit can tell Claude how to work; it cannot switch models by itself.

`loci learn off` deletes the stored messages. Approved habits stay until you remove them.

Scheduled prompts you wrote, such as `/loop`, look the same as typed ones and may be learned from.

## Choosing the model

Background calls use Haiku. Choose Haiku or Sonnet in Settings on the web page; the choice applies from the next call. For any other model, add `LOCI_MODEL` to `~/.claude/settings.json`. It overrides the choice on the page:

```json
{ "env": { "LOCI_MODEL": "sonnet" } }
```

The MCP tools read only the current project's memory. To let Claude name another project, set `LOCI_CROSS_PROJECT` to `1` the same way. The viewer (`loci ui`) always shows every project.

Background calls see only the environment variables `claude` needs to run, sign in and reach the API. If your setup needs another one (a custom gateway key, say), list its name in `LOCI_ENV_PASSTHROUGH`, comma-separated.

The running worker keeps the settings it started with, so close your other Claude Code sessions, stop it, then start a new session:

```
kill "$(cat ~/.loci/worker.pid)"
```

Events not yet turned into memories stay in the database and are picked up later. To go back to the model chosen on the page, remove the line and restart the same way.

## Check that it works

Use Claude Code for a few tool calls, type `loci compress`, wait about a minute, then type `loci status`. Errors are logged in `~/.loci/logs/`.

## Command line

The same commands work in a terminal, plus `forget <id>`, which deletes a memory of the project in the current directory. `loci` is not added to your `PATH`: run it from a clone of this repository, or `npm link` inside the clone.

```
node src/cli/loci.js status
node src/cli/loci.js find login
```

## Update

```
claude plugin marketplace update loci-anchor
claude plugin update loci-anchor@loci-anchor
```

Start a new session. It replaces the old worker by itself. The first run of 0.11.0 or later merges, once, projects that earlier versions split by folder: a folder inside a git repository joins that repository, and a folder no session ever started in joins the nearest listed project above it (never the home folder). The second rule is a guess, made from the folder name if the folder is gone. A copy of the database from before the merge is kept at `~/.loci/memory.db.before-merge.bak`, and restoring it is the only way to undo the merge. Model changes are recorded on Claude Code versions with the `PostModelSwitch` hook (tested with 2.1.332). The first run after upgrading from 0.8.x changes the database and keeps a copy at `~/.loci/memory.db.v5.bak`; from 0.6.3, 0.6.4 or 0.7.x the copy is `memory.db.v4.bak`. The first run after upgrading from 0.2.x changes the database and keeps a copy of the old one at `~/.loci/memory.db.v1.bak`; delete that file once you no longer need it.

Versions were renumbered after 0.19.3, and what came next is 0.14.2. If you are coming from the old numbering (0.15 to 0.19.3, from before the renumbering; today's 0.15.0 and later are not meant), stop the old worker once after updating, then start a new session; it looks newer than the new version and is otherwise kept:

```
kill "$(cat ~/.loci/worker.pid)"
```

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
