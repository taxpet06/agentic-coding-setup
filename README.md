# Agentic coding setup

One repository that turns any machine into a coding-agent workstation you can drive from your phone.

It holds two things:

- **The setup**: Claude Code and Codex configuration, skills, hooks, MCP servers and project context, installed on a new machine with one script.
- **The Hub**: a private web app (installable on an iPhone Home Screen or a desktop) that runs Claude Code and Codex on every machine you own. You name a project in plain words, the right machine runs the agent in the right repo, and the result comes back as a notification with the changes already pushed. At night it keeps working through a task list while you sleep and leaves a report for the morning.

Everything runs on your own machines over [Tailscale](https://tailscale.com). Nothing is exposed to the public internet, and this repository holds no credentials.

## What the Hub does

**Run agents from anywhere**
- Start a thread with a sentence like "fix the camera jitter in my-game". The Hub finds the repository by name across every Git repo on the machine, so you never type a path.
- Watch the work stream in live: each tool call opens to its command and output, each edit to its diff, and the agent's to-do list sits at the top of the turn.
- Answer from the phone: permission prompts become Allow/Deny cards and the agent's questions become tappable choices, each with a push notification.
- Queue follow-ups, stop a turn, edit or retry a message, fork a thread, and run slash commands and skills from a searchable `/` menu.
- Attach images and files (picker, paste, drag and drop, or dictation for the text). The agent can send files back too: reports, charts, CSVs, logs and PDFs open in a built-in viewer.
- Browse each machine's disk read-only, with viewers for code, Markdown, CSV, images and PDFs. Secret-looking files need a deliberate reveal.

**Several machines, one app**
- Every machine running the Hub appears in one app. Threads and projects from all of them are listed together, and a repo cloned on several machines shows as one project.
- With a Tailscale Service, one address serves the app from whichever machine is on.
- Pushing an update to this repo makes every Hub pull it at once, restart onto it when idle, and reload any open app.

**Several accounts, one conversation**
- Any number of Claude accounts and Codex logins per machine. Each shows a live usage meter (5-hour and weekly windows).
- When an account nears its limit, the thread moves to the next one mid-conversation. Between Claude accounts the session itself is carried over; to and from Codex the new agent gets a transcript of what it missed. The thread shows each handoff and why.
- Model, reasoning effort, permission mode and skill routing are set per thread.

**Night shift**
- Pick a machine, your sleep and wake-up times (in your own time zone, detected automatically) and a usage cap.
- Each night it works through a queue: your tasks for tonight first (one list per project, editable from the app), then your recurring every-night tasks, then built-in steps you can switch on or off: updating dependencies and skills, a bug hunt with phone- and desktop-size screenshots compared against the night before, a scan for new tools worth trying, a health check of every project, and a round of improvement ideas that it then builds.
- It only spends usage it can afford: a usage window that refills before you wake up may be used fully, anything else stops at your cap.
- Nothing lands on `main`. Each repo gets a separate worktree on a `night/<date>` branch, and nobody is asked anything overnight.
- In the morning there is one notification and a report in the **Night** tab: what each step did, screenshots, code changes, usage spent, a PDF, and a **Review and merge** button that walks you through the branch. Reports are kept for 30 days.

**Projects that stay in sync**
- `hub scan` indexes every Git repo under your home folder; projects outside it can be added from the app's folder browser, which can also turn any folder into a new private GitHub repo.
- Graphify code graphs let agents ask "where does X live" before they search files.
- After every agent turn, the repos it touched are committed and pushed, under strict guards (see Safety).

## How it fits together

```
phone / laptop browser
   │  HTTPS from Tailscale; only your tailnet login gets in
   ▼
Hub agent on machine A (hub/server.mjs) ──── tailnet ────  Hub agent on machine B
   ├─ runs `claude -p` / `codex exec` in the project's folder
   ├─ relays approvals, questions and files through a small MCP server (hub/mcp.mjs)
   ├─ picks the account (Claude accounts first, Codex last) and hands over on limits
   └─ after each turn: `hub push` (commit, bring in new commits, push) and a Web Push notification
```

The app is plain HTML, CSS and JavaScript with no build step. The agent is Node with one dependency (`web-push`). Claude Code hooks keep every session on the machine in sync, including terminal ones.

## Install

```bash
git clone <repository-url> ~/agentic-coding-setup
cd ~/agentic-coding-setup
./bootstrap.sh
```

On Windows, clone in Git Bash with two settings, so the checkout doesn't stop at Windows' path length limit or on the repo's skill links:

```bash
git clone -c core.symlinks=false -c core.longpaths=true <repository-url> ~/agentic-coding-setup
```

One clone is enough; you don't need a second copy of the repo. If you already cloned without these settings, `./bootstrap.sh` turns them on and restores any files the checkout left out.

`bootstrap.sh` is safe to run again at any time. It installs or configures Node.js, Claude Code, Codex, `uv`, Graphify, Defuddle, Vercel, the shared Claude and Codex configuration, skills and skill packs, MCP servers, the Hub and Tailscale. On Windows, run it in Git Bash. It prints anything missing; fix that and run it again.

It never logs in for you. Afterwards, log in once per account:

```bash
<claude-profile-launcher>     # one per Claude account (see HUB.md, "Any number of accounts")
codex login
gh auth login                 # for creating and pushing private GitHub repos
tailscale_up                  # Unix; on Windows use the Tailscale tray app
```

Then start the app with `hub app`, open the HTTPS address it prints, and add it to your Home Screen. Turn on notifications from the Machines tab. `HUB.md` covers the one-time Tailscale settings (HTTPS certificates, and the optional shared address).

The bug hunt's screenshots and the night report's PDF use agent-browser's Chrome. On Linux, install its system libraries once with `agent-browser install --with-deps`.

## Command line

```bash
hub scan [--graph]          # index Git repos (and build or refresh their graphs)
hub find <word>             # find a project by any part of its path
hub project <folder>        # git init + private GitHub repo + index + graph (--local to skip GitHub)
hub app [stop|logs]         # run the Hub app as a background service
hub serve                   # Claude Code Remote Control, for the Claude iOS app
hub pull | hub push <repo>  # manual sync, if you ever need it
hub backup [list]           # copy the Hub's data to the Windows side now (WSL), or list the copies
hub restore <date>          # unpack a copy into a new folder; live data stays as it is
hub selftest                # sync guard tests and the app's logic tests
hub doctor                  # read-only setup check: OK / WARN / FAIL per item, with the fix
```

## Safety

- **Only you get in.** The app accepts browsers carrying your tailnet login and peer hubs that are yours or tagged by a tailnet admin. Tailscale Funnel (public) traffic is refused.
- **Pushes are limited to your own repos.** Auto-commit only applies to origins matching `HUB_PUSH_ONLY` (set it to your GitHub account or organization). Everything else is pull-only.
- **Secrets never get committed.** A repo is skipped and reported if a commit would include `.env*`, keys, certificates, credential files or SQLite databases.
- **No history rewriting.** Pulls are fast-forward only, pushes rebase your commits onto new remote ones (or merge, if you have merged something locally), conflicts abort and get reported, and nothing is ever force-pushed. Concurrent syncs queue behind one lock.
- **Files from disk never run in the app.** The viewer serves them sandboxed, with no scripts.
- **Night work waits for you.** It lives on `night/<date>` branches in their own worktrees, which the sync never pushes, and overnight permission prompts are declined rather than left waiting.

Failures land in `~/.claude/hub/failed` and are shown at the start of the next session (and on your phone through ntfy, if you set `HUB_NTFY_TOPIC`).

## Backup

On WSL, the Hub copies its conversations, notes and lists to `%LOCALAPPDATA%\HubBackup` on the Windows side once a day and keeps 7 days. That covers a broken WSL disk, not a dead drive, and attachments aren't included. `hub restore <date>` unpacks one next to your live data. Details: [HUB.md → Backup](HUB.md#backup-wsl-only).

## Repository layout

| Path | What it is |
|---|---|
| `bootstrap.sh` | Machine setup; safe to re-run. |
| `capture.sh` | Copies this machine's live Claude and Codex setup back into the repo. |
| `hub/` | The Hub: `server.mjs` (agent and API), `lib.mjs` (pure logic), `cli.mjs` (`hub` command), `mcp.mjs` (approvals and file relay), `public/` (the app), tests. |
| `bin/` | `hub` shim and Tailscale helpers. |
| `claude/`, `codex/`, `agents-skills/` | Shared configuration, hooks, rules and skills. Big third-party skill packs aren't stored here: `bootstrap.sh` clones them into `~/.agents/` and links them in (the repo keeps only the links). `claude-animation-skills` and `fullstack-dev-skills` follow their latest version; `design-taste-frontend` (taste-skill) is cloned at the commit pinned in `TASTE_SKILL`. |
| `HUB.md` | Full operator guide: multi-machine setup, accounts, threads, night shift, safety model. |
| `SECURITY.md` | Short threat model and the code/tests that enforce the Hub's protections. |
| `docs/hub-internals.md` | How each Hub feature works inside, one section per feature. |
| `DESIGN.md`, `PRODUCT.md` | The app's design system and product brief. |
| `mcp.md` | MCP server and OAuth notes. |
| `CLAUDE.md` | Instructions for agents working in this repo (including "hub mode": work on any project by name). |

## Updating

```bash
git pull && ./bootstrap.sh
```

Running Hubs update themselves: a push to this repo reaches every machine within seconds. After changing a skill, hook or setting on a machine, bring it back here with `./capture.sh`, review `git diff`, then commit.

## Troubleshooting

- **A project isn't found**: run `hub scan` (add `--graph` if its graph is missing).
- **The phone can't connect**: check Tailscale is signed in, HTTPS certificates are on, and `hub app` is running (`hub app logs` shows why not).
- **A push didn't happen**: the reason is shown at the next session start; check `HUB_PUSH_ONLY` and the secret guard.
- **No PDF or screenshots in the night report**: run `agent-browser install --with-deps` on that machine.
- **Something on this machine isn't set up right**: run `hub doctor`. It changes nothing and prints one OK / WARN / FAIL line per check (Node, the `hub` launcher, hook files, owner.json, the project index, leftover code maps, an empty `~/.git`, account logins, Tailscale, the Hub app, this repo's git state, agent-browser, and on Windows the HubAgent logon task, the repo's long-path setting and its skill links), each with the command that fixes it. Paste its output when asking for help.
- **Check an install**: `hub doctor`, `hub selftest`, `claude plugin list`, `claude mcp list`, `ls ~/.claude/skills`, `ls ~/.codex`.

## Privacy and licenses

Login state, tokens, conversations, usage data and per-machine Hub state stay in your home folder (on WSL, with a daily backup in your Windows user folder) and are never captured here. Third-party skill packs, MCP servers, CLIs and services keep their own licenses and terms.
