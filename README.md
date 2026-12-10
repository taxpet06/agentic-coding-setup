# Agentic coding setup

This repository is the portable setup for Claude Code and Codex on a development machine. It is also the source for the Hub: a Tailscale-only phone interface that finds local projects, runs coding agents, keeps conversations alive across Claude accounts and Codex, and synchronizes eligible Git repositories.

In practice, this gives you one coding entry point:

- shared Claude/Codex rules, skills, hooks, MCP configuration, and project context;
- project discovery by name, without typing a local path;
- Graphify code graphs that agents can query before searching source files;
- multiple configured Claude accounts → Codex fallback with transcript handoff;
- a phone PWA for starting, following, approving, and steering work;
- guarded pull/commit/push automation after agent turns.

This is a public setup repository, so it contains only configuration and skills, never credentials. Login state, tokens, conversation history, account data, and machine-specific Hub state stay under your home directory.

## Install

On a new machine:

```bash
git clone <repository-url> ~/coding-setup
cd ~/coding-setup
./bootstrap.sh
```

`bootstrap.sh` is idempotent and can be run again after `git pull`. It installs or configures Node.js, Claude Code, `uv`, Codex, Graphify, Defuddle, Vercel, shared Claude/Codex config, skills, skill packs, Ponytail, GSD, MCP servers, Hub, and Tailscale where possible. It also creates a gitignored local Claude permission file allowing Hub sessions to work in projects under `$HOME`.

It does not perform interactive logins. After it finishes, log in as needed:

```bash
<claude-launcher-a>
<claude-launcher-b>
codex login
gh auth login                 # needed for private GitHub project creation/push
tailscale_up                  # Unix; Windows uses the Tailscale tray app
```

Read `mcp.md` for extra MCP and OAuth setup. The script prints missing prerequisites and logins; fix those messages and run it again.

## Use the Hub

From a terminal:

```bash
hub scan                 # index Git repositories under $HOME
hub find my-project      # search the index by any path fragment
hub scan --graph         # build or refresh Graphify graphs too
hub app                  # start the phone-facing Hub app
hub serve                # start Claude Code Remote Control
hub selftest             # test app logic and guarded Git syncing
```

For phone use, enable HTTPS certificates in Tailscale DNS once, run `tailscale_up` and `hub app`, then open the HTTPS address it prints in Safari and choose **Add to Home Screen**. In Hub, start a thread and write something like:

```text
fix the camera jitter in my-project
```

Hub matches the project name against `~/.claude/hub/projects.tsv`, runs on the selected machine, streams the work, and notifies you when the turn finishes. A thread can be pinned to a project or machine, or left in Auto mode. Account fallback keeps the same conversation moving when a Claude account reaches its limit.

`HUB.md` is the detailed operator guide. It covers remote machines, permissions and approvals, queues, account handoff, slash commands, file attachments, notifications, project creation, and the full safety model.

## Project discovery and graphs

`hub scan` writes `~/.claude/hub/projects.tsv`. Names are paths relative to `$HOME`, so `hub find` can locate nested repositories by a word in their path. Projects created outside `$HOME` through Hub are remembered in `~/.claude/hub/roots.txt`.

`hub scan --graph` refreshes an existing repository graph or creates a code-only graph under `~/.claude/hub/graphs/`, keeping generated graph files out of project diffs. A session started in this repository is instructed to find the project, load its own `CLAUDE.md`, query its graph, and then work with absolute paths.

Create or update a project explicitly:

```bash
hub project /path/to/folder              # Git + private GitHub repo + index + graph
hub project /path/to/folder --local      # local only; no GitHub repo
hub graph /path/to/folder                # build or refresh one graph
```

## What agent threads support

The Hub agent runs Claude Code and Codex locally through their CLIs. Threads support Claude usage meters and fallback, transcript handoff, per-thread model/reasoning/permission settings, queued messages, stop/edit/retry/fork/compact/context/usage/review, approval and question cards, skills and slash commands, uploads, agent-created reports/images/CSVs/logs/PDFs/source files, and Web Push notifications.

The app is a PWA served by each machine's Hub agent. Tailscale supplies identity and HTTPS; the service is not exposed to the public Internet.

## Git synchronization and safety

Global hooks pull repositories at session start, remember repositories touched by edits, and attempt a guarded sync after each turn. The sync only pushes origins allowed by `HUB_PUSH_ONLY` (set this to your own GitHub organization or account; the private default is intentionally omitted here), refuses `.env*`, keys, certificates, credentials, and SQLite databases, uses fast-forward-only pulls and `pull --rebase --autostash`, never force-pushes, serializes concurrent syncs, and records failures in `~/.claude/hub/failed` with optional ntfy notifications.

Use `hub pull` or `hub push <repo>...` for explicit recovery. Do not manually pull, commit, or push a project from a Hub agent session; the hooks are responsible for that lifecycle.

## Repository layout

| Path | Purpose |
|---|---|
| `bootstrap.sh` | Idempotent installation and machine setup. |
| `capture.sh` | Copies the live Claude/Codex setup back here for review and commit. |
| `bin/hub` | Shell shim for `hub/cli.mjs`. |
| `bin/tailscale_up`, `bin/tailscale_install` | Tailscale and Hub startup helpers. |
| `hub/` | Hub PWA, agent service, CLI, routing, MCP relay, attachments, and tests. |
| `claude/` | Shared Claude config, hooks, and non-GSD skills. |
| `agents-skills/` | Skills installed for Claude and Codex. |
| `codex/` | Codex rules, hooks, skills, and portable config. |
| `HUB.md` | Detailed Hub documentation and architecture. |
| `mcp.md` | MCP connection and login notes. |
| `CLAUDE.md` | Instructions for agents working in this setup repository. |

## Update and capture

Update a machine with:

```bash
git pull
./bootstrap.sh
tailscale_up       # if the Hub service needs to be started again
```

When you change a skill, setting, hook, or Codex rule on the machine:

```bash
./capture.sh
git diff --stat
git diff
git add -A
git commit -m "Update coding setup"
git push
```

`capture.sh` excludes generated GSD and synced skill directories. Always review the diff and never copy credentials or login state into this repository.

## Troubleshooting

- `hub find` returns nothing: run `hub scan`; use `hub scan --graph` when the graph column is missing.
- The phone cannot connect: confirm Tailscale is signed in, HTTPS certificates are enabled, and `hub app` is running. Use `hub app logs` and `hub app stop` as needed.
- A push did not happen: inspect the failure shown at the next session start; check the origin allowlist and guarded files.
- A command is missing: read the end of `bootstrap.sh`, install the named prerequisite, and rerun it.
- Verify the installation with `hub selftest`, `claude plugin list`, `claude mcp list`, `ls ~/.claude/skills`, and `ls ~/.codex`.

## Privacy and licensing

Treat this as a private personal configuration repository unless you intentionally make it public. Third-party skill packs, MCP servers, CLIs, and services retain their own licenses and terms.
