# Project hub: phone → any machine → any project

Two ways in from your iPhone, both built on the same index, graphs and git sync:

- **Hub app** (`hub/`): one Home Screen app that lists every machine on your tailnet running the hub. Each machine shows its projects, its conversations, and how much of each agent account is left. You say "fix the camera jitter in battlefield", and the machine finds the repo, runs the agent, commits and pushes, and notifies you. When Claude personal runs out it switches to Claude school, then to Codex, and the conversation carries across.
- **Remote Control** (`hub serve`): Claude Code's own remote, in the Claude iOS app. Use it when you want to approve tool calls one by one.

## Use it

| When | Do |
|---|---|
| Once per tailnet | Tailscale admin → [DNS](https://login.tailscale.com/admin/dns) → **HTTPS Certificates → Enable**. iOS only installs web apps and delivers their notifications over HTTPS |
| Once per machine | `./bootstrap.sh` (installs `hub` and its hooks, the `$HOME` permission, the first index, and the app's deps). On Windows run it in Git Bash (Claude Code needs Git for Windows anyway); it installs Node, Claude Code, uv and Tailscale with winget/PowerShell and writes `.cmd` launchers too. `tmux` is optional on Linux. Log in once each: `claude-personal`, `claude-school`, `codex login` |
| Each time | Linux: `tailscale_up` → `hub app` (systemd user service `hub-agent` + `tailscale serve`), `hub serve` (Remote Control), background graph refresh. Windows: sign in to Tailscale from the tray, then `hub app` (logon task `HubAgent`, hidden) and `hub serve` |
| Once per phone | Open the `https://<machine>.<tailnet>.ts.net/` link `hub app` prints, in Safari → Share → **Add to Home Screen**. Open Hub from the Home Screen → **Notifications → Turn on** |
| On the phone | Hub → **Threads** tab → **+** → "do X for battlefield" (project and account default to Auto). Follow-ups go in the same thread |
| Sync problems on your phone too (optional) | ntfy iOS app, subscribe to a long random topic, `export HUB_NTFY_TOPIC=<topic>` in `~/.bashrc` |

Commands (Linux, macOS and Windows; `hub` is `hub/cli.mjs`): `hub app [stop|logs]`, `hub scan [--graph]`, `hub find <word>`, `hub pull`, `hub push <repo>...`, `hub serve`, `hub selftest`, `hub doctor` (read-only setup check: one OK / WARN / FAIL line per check, each with its fix). State lives in `~/.claude/hub/`: `projects.tsv` (index), `threads/`, `accounts.json` (limits and usage), `push.json` (VAPID keys and phone subscriptions, mode 600), `failed` (sync problems shown to the next session).

## Use it from a computer

- **On the machine running the hub**: `hub app`, then open http://localhost:7787 in any browser. A browser on the machine itself gets in without Tailscale (`HUB_LOCAL=0` in the service turns that off on a shared computer).
- **From any other computer**: sign it in to your tailnet (install Tailscale), then open `https://<machine>.<tailnet>.ts.net`. Every hub on the tailnet shows up in the sidebar, whichever one you open.
- **Not on the public internet, on purpose**: the hub runs agents that can edit and push your code, so it only answers your Tailscale identity or the local machine. Tailscale Funnel traffic is refused.
- **Navigation**: tap the Hub logo (top left on the phone, top of the sidebar on desktop, where hovering opens it too) and every section (Machines, Threads, Projects, Accounts, Night, Files, Settings) springs out around it as bubbles while the rest of the app dims; drag a bubble around and let go and it springs back (the further you pull it, the faster), tap one to go there, or anywhere else (or Escape) to close. Threads and Projects cover every machine at once (see below); Accounts, Night and Files point at the open machine, or else the last one you opened. The logo is drawn to match the theme.
- **Settings** (per device, kept in that browser): **Theme**, Default dark, Default light, Aero (a Frutiger Aero restyle: sky and bubbles behind frosted glass, glossy gel buttons) or DORFic (its future-industrial subgenre: warm frosted glass over a technical grid and orange light ribbons, orange gel buttons, a chrome-and-charcoal logo with a glowing core, glossy hexagon section bubbles), and DORFic dark (the same world at night: smoked glass on a near-black grid, the orange ribbons as the light). Every theme paints the strip behind the desktop app's window controls in exactly its own top-edge colour, so the controls blend in. **Motion**: Match this device (the default: when the system asks for less motion, such as Windows Settings → Accessibility → Visual effects → Animation effects off, or iOS Reduce Motion, the app keeps its animations quiet) or Full motion (every animation regardless). Each address (`<machine>.<tailnet>.ts.net`, `hub.<tailnet>.ts.net`, localhost) remembers its own, since browsers keep settings per address.
- **Desktop layout** (1000px and wider): machines, account meters and threads in a sidebar, the open screen beside it. Enter sends, Shift+Enter is a new line. Chrome, Edge and Firefox can install it as an app (address bar → Install) and show its notifications.

## Night shift (work while you sleep)

The **Night** tab. Pick the machine at the top (the one with a green dot works at night; switching it on for another machine moves it there), turn it on, and set when you sleep and wake up and your time zone (automatic from the device you're on, or pick one). Each night that machine works through a list on its own, one step at a time:

1. Your tasks for tonight from **Up next** (one list per project; tap one to change it or move it to another project), then your **Every night** tasks: recurring ones that run each night until you remove them, each with a switch to pause it.
2. Update dependencies and skills (the copies in this repo; nothing is installed on the machine).
3. Hunt bugs and slow spots in the Hub app, with screenshots at phone and desktop size compared against the night before.
4. Look for new tools: Claude Code and Codex releases, skills, plugins, MCP servers, repos. A shortlist with a verdict each; nothing installed.
5. Check every project: sync problems, dependency audits, tests run in throwaway worktrees, and where you left off.
6. Remember what it learned: notes on your preferences, decisions, people and open ends from the day's threads (`~/.claude/hub/memory/notes.md`, private, never in a repo), turned into a graph and merged with every project's graph (`~/.claude/hub/memory/everything.json`). Every Claude and Codex thread is told about it, so agents check it before asking you again.
7. Find improvements: ideas join **Up next** and get built the same night, up to three rounds while there's time and usage.

Steps 2 to 7 are listed under **Every night → Built in**, each with a switch: turn one off to skip it until you turn it back on.

- **Ready for tonight?** Before a night starts, a card at the top of the Night tab checks it: switched on here, the times, room on each account, agent-browser, free disk space, what's queued, whether the hub repo can pull its updates, what keeps the machine awake tonight (**Stays awake**) and, on Windows and WSL, whether closing the lid while plugged in would put it to sleep (**Closing the lid**, from `powercfg /qh`, read at most every 5 minutes) with the setting to change. One green line when all is well; otherwise each check with what to fix, and **Check again**. It only looks; it never installs or changes anything (`GET /api/night/check`).
- **Stays awake:** while a night runs, the hub keeps the machine from going to sleep (the screen can still turn off): on Windows and WSL a hidden PowerShell that calls `SetThreadExecutionState`, on Linux `systemd-inhibit`, on macOS `caffeinate`. It stops when the night ends, is stopped, or the hub stops, and starts again if the hub restarts mid-night. It never changes a power setting (`hub/platform.mjs` `awakeHelper`).
- **Nothing lands on main by itself.** Each repo it works in gets a git worktree under `~/.claude/hub/night/<date>/work/` on the branch `night/<date>`, with no upstream, so the hooks never push it. **Review and merge** on the morning report opens a thread that walks you through the branch and asks before merging. Each step that changed code has a **Keep** switch: turn one off (remembered per night on that device) and the button says `Review and merge (2 left out)`; the review thread is told to take those steps' commits out with `git revert` before merging (each step records its commit range, `base..head`, in `run.json`). Every repo it merges is pushed after each turn, not just the hub repo.
- **Usage:** steps run on whichever account still has night budget. A usage window that refills before you wake up may be used to the end; any other stops at the cap you set (50% by default), and that includes the weekly window. When every account is capped it waits for the next reset, or stops early if none comes before morning. A task can require one account (the **Account** picker, say Claude personal for a task that reads Gmail): it runs only there, other steps go first while that account is full, and it starts as soon as the account resets. If it never gets room, the report shows it as waiting for that account and it stays queued for the next night.
- **Quiet:** night threads never ask you anything (questions and permission prompts are declined and listed in the report) and send one notification, the morning report, 15 minutes before wake-up.
- **Morning report:** at the top of the Night tab, with the last 30 days of nights under it (older ones are deleted; an unmerged branch stays in its repo), with each step's summary, screenshots, changes and usage, plus a PDF (`~/.claude/hub/night/<date>/report.pdf`). The PDF and the bug hunt's screenshots need agent-browser's Chrome to run on that machine: `agent-browser install --with-deps` once.
- **Try it:** when a night changed the app's look (anything under `hub/public` in its hub worktree), the report shows **Try it** next to Review and merge. It opens that night's front end at `/preview/<night>/` (a new tab on desktop, the same tab on the phone) against the live data, under a banner with a way back. The night's server changes aren't in it, it never installs itself over the live app, and once the branch is merged and its worktree cleaned up the link is gone (`/preview/<night>/` answers 404).
- Every step is a normal thread too (project `<repo> · night`), so you can watch one live. **Start now** runs a night shift until the next wake-up; **Stop** ends it and writes the report.

## One address (one Home Screen icon for every machine)

Each machine's own address (`https://<machine>.<tailnet>.ts.net`) only opens while that machine is on. A [Tailscale Service](https://tailscale.com/kb/1552/tailscale-services) gives you one name, `https://hub.<tailnet>.ts.net`, that every hub machine serves together; Tailscale sends you to whichever of them is on. Free on every plan (up to 10 Services). Needs Tailscale 1.86 or later on the machines, and a current Tailscale app on the iPhone.

### What every machine shares (works on any address, shared or not)

- **One toolbar** on Threads and Projects: a search box, and (when more than one machine is on) machine chips: **All machines** or one machine. The choice is shared by both tabs and remembered. Machines that are off aren't shown at all.
- **Threads tab**: every machine's threads together, each row naming its machine. **By project** (the default) shows the last 24 hours, plus anything working or waiting on you, grouped by project (clones of one repo on different machines are one group). **History** is every thread, newest first. Search matches titles, projects and machine names; from 3 characters it also searches what was said in every thread (an **In messages** section with a line around each match), and opening one jumps to that message.
- **Rename**: tap a thread's title at the top of the thread, type, Enter (Escape cancels). A rename doesn't count as activity, and a name you gave survives editing the first message.
- **Projects tab**: every machine's projects together. Clones of the same remote are one project, however the remote is written (`git@github.com:a/b.git`, `https://github.com/A/b`, …): the row shows which machines have it. Tap it to start a thread; with copies on several machines, pick one under **Start on** (or pick the machine chip first). Projects with no remote stay per machine. Below the list: a new project from a folder, and a rescan, for the chosen machine or all of them.
- **Is it on GitHub?** Each Projects row says, per machine, what isn't safe on GitHub yet, in yellow: `3 files not committed`, `2 commits not pushed`, `local only` (`behind by 4` alone stays grey: nothing is at risk). Nothing extra means all pushed. It's `git status` against the last fetch (`GET /api/sync`, cached a minute), so it never fetches. Your own repos (the `hub push` allow-list) get **Push now**, which runs `hub push` on that repo; a failure shows the reason from `~/.claude/hub/failed` in red.
- **New thread form**: the project picker also lists projects that live only on other machines (under *On other machines*); picking one moves your draft to that machine.
- **Same code**: a push of this repo tells every other hub to pull it at once (and each also checks every 5 minutes); a hub restarts onto new code as soon as no turn is running, and an open app reloads itself onto it within 20 seconds (never while you're typing). Each machine card on the Machines screen shows the commit that hub runs (`code abc1234 · 3h ago`, yellow `behind` when an online peer has a newer one), and Settings names the machine serving the app, so "is my fix live here?" is a glance.
- **Same repos**: every turn starts with `git pull --ff-only` in its repo, so a project cloned on several machines starts from whatever the others pushed (until now only Claude turns did, through the session hook). If it can't fast-forward, the turn says so and works on that machine's copy; `hub push` after the turn reconciles.
- **Notifications from any machine**: turning notifications on through one hub shares that phone with every other hub (with the keys it was made with), and hubs that were off catch up within 10 minutes of coming back. Any machine can notify you even when the one you signed up through is off. Those keys only travel hub to hub; a browser asking for them is refused.

### Set it up

Once per tailnet, in the [Tailscale admin console](https://login.tailscale.com/admin):
1. **Update first.** Every machine must run this version of the hub once *before* it's tagged: a tagged machine reports `tagged-devices` instead of your login, so the hub saves you as its owner (`~/.claude/hub/owner.json`) while it still can. Check with `cat ~/.claude/hub/owner.json` on each machine. A machine tagged without one lets nobody in remotely until you write it by hand on that machine: `echo '{ "login": "<your tailnet login>" }' > ~/.claude/hub/owner.json` (picked up within 30 seconds).
2. **HTTPS certificates** on: [DNS](https://login.tailscale.com/admin/dns) → HTTPS Certificates → Enable (already done if a machine address works on the phone).
3. **Policy file** ([Access controls](https://login.tailscale.com/admin/acls)), merged into what's there:
   ```json
   "tagOwners":     { "tag:hub": ["autogroup:admin"] },
   "autoApprovers": { "services": { "svc:hub": ["tag:hub"] } },
   "grants":        [{ "src": ["autogroup:member"], "dst": ["svc:hub"], "ip": ["443"] },
                     { "src": ["tag:hub"], "dst": ["tag:hub"], "ip": ["7787"] }]
   ```
   Merge into existing `tagOwners` / `autoApprovers` / `grants` blocks rather than adding second copies. The second grant lets hub machines reach each other once they're tagged (a rule written for your devices doesn't cover tagged ones); without it each machine shows only itself. On Windows, `hub app` needs PowerShell opened with "Run as administrator" the first time, to create the task that starts the hub at sign-in.
4. **Define the Service**: [Services](https://login.tailscale.com/admin/services) → Define a Service → name `hub`, endpoint `tcp:443`.

Once per machine:
1. [Machines](https://login.tailscale.com/admin/machines) → the machine → ⋯ → Edit ACL tags → `tag:hub` → Save. A tagged machine belongs to the tailnet rather than to you: its key no longer expires, and rules written for your user no longer cover it.
2. On the machine: `hub app` (Windows: in Git Bash). It still serves the machine's own address and now also `svc:hub`, and prints `Shared address: https://hub.<tailnet>.ts.net/`. If it says approval is needed, approve the machine on the Service's page (or check the `autoApprovers` rule).
3. `hub app stop` drains the machine out of the Service before stopping it.

On the iPhone:
1. Update the Tailscale app and make sure it's connected.
2. Open `https://hub.<tailnet>.ts.net` in Safari → Share → Add to Home Screen → open Hub from the Home Screen.
3. **Notifications → Turn on** (a test arrives right away).
4. Delete the old per-machine Hub icons.

If the app says "Only the tailnet owner can use this hub" on the shared address, Tailscale isn't passing your login through the Service: keep using a machine address and tell the agent.

Safety: the hub only accepts browsers carrying your tailnet login (Tailscale stamps it and strips forged ones), and peer hubs that are either yours or tagged `tag:hub`, which only a tailnet admin can apply. Before this, two tagged machines would have trusted each other's `tagged-devices`.

## How the Hub app works

```
iPhone (Home Screen PWA, https://dell-linux.<tailnet>.ts.net)
  │  tailscale serve (HTTPS, stamps your tailnet login)
dell-linux: hub-agent (hub/server.mjs, :7787, loopback + tailnet IP only)
  ├─ /api/d/dell-linux/...  → runs here
  └─ /api/d/hp-linux/...    → proxied over the tailnet to hp-linux:7787 (peer checks `tailscale whois` = same owner)
```

- **Devices**: `tailscale status` lists peers; any peer answering `:7787/api/info` is a hub. Offline hubs stay listed with their last state.
- **Routing**: a thread pinned to a project runs there. An Auto thread matches the first message against the project index (`hub/lib.mjs` `matchProject`: "battlefield" → `Github/dali/3dbattlefield`, "battlefield to vercel" → the `-vercel` sub-repo). With no match it runs in this repo, where CLAUDE.md's hub mode takes over.
- **Accounts**: personal → school → Codex (`pickProvider`). Claude's stream reports each account's 5-hour usage (`rate_limit_event`). An account at 90% hands over early, and a rejected one is skipped until its reset time. Codex is used only when both Claude accounts are out, and the thread goes back to Claude as soon as one has room.
- **Any number of accounts**: each machine finds its own. Every `~/.claude-<name>` profile is a Claude account (add one by running `node ~/agentic-coding-setup/hub/claude-profile.mjs <name>` and typing `/login` once), `~/.codex` and any `~/.codex-<name>` are Codex accounts (log in with `CODEX_HOME=~/.codex-<name> codex login`). Claude accounts are tried in order, Codex ones last; `~/.claude/hub/accounts.order` (one id per line, e.g. `school`, `personal`, `codex-lab`) changes the order. Colours come per family, so existing accounts keep theirs. Choosing a Codex account in the app swaps the model list for Codex's own models.
- **Continuity**: switching between the Claude accounts copies the session transcript (`<config>/projects/<slug>/<id>.jsonl`) to the other profile and resumes the same session id. The hub sets `CLAUDE_CODE_DISABLE_ACCOUNT_DIALOG=1` on its Claude runs so these handoffs keep working on Claude Code 2.1.341 and later, which otherwise refuse to resume another account's session. Switching to or from Codex hands over a transcript of the turns the new agent missed, plus any partial work. Each switch shows in the thread as a handoff line saying who took over and why.
- **After every turn**: `hub push <repo>` (same owner allowlist and secret guard as the hooks), then a push notification to every phone subscribed on any hub ("battlefield · done", first line of the answer).
- **Model and effort**: chosen per thread in the composer and kept until you change them. The model applies to Claude turns (`--model`). Codex keeps its `config.toml` model. Effort applies to both (`--effort` / `model_reasoning_effort`). Default means the account's own settings, or `HUB_CLAUDE_MODEL` if the unit sets it.
- **Queue and stop**: every message joins the thread's queue. It runs at once if the thread is idle, otherwise after the current turn ends, whether it finished, failed or you stopped it. Queued messages can be edited (pulled back into the input) or removed. Sending the exact same text and attachments again, while the first copy is still queued or running or within a minute of it, is held back with **You just sent this. Send it again?** under the input (the text stays); **Send again** queues it anyway. While a turn runs and the input is empty, the send button is Stop. With more queued, only failures send a notification. A LinkedIn safety link (`linkedin.com/safety/go/?url=…`) in a message is swapped for the real link inside it before it's queued, so the thread, its title, Claude and Codex all see the job page itself (`hub/lib.mjs` `unwrapLinks`); messages already sent stay as they were.
- **Stuck turns**: when a running turn has printed nothing for 10 minutes (`HUB_QUIET_MIN`), the thread band and its rows add **No output for N min** in warn yellow, and the phone gets one notification, `<project> · quiet for 10 min`, per quiet spell. It clears as soon as the agent prints again. Time spent on an Allow/Deny or question card doesn't count. Night threads get a `Quiet for N min at <time>` note in the turn instead of a notification (`hub/lib.mjs` `quietFor`). A turn cut off by a hub restart is marked **Interrupted**, the phone gets one `<project> · interrupted` notification (not for night threads), and while it is the thread's last turn a **Continue** button asks the agent to check what was already done and carry on.
- **Permissions**: per thread, like model and effort: Auto mode, Ask me, Accept edits, Plan only, Bypass permissions (`--permission-mode`; Ask me is `manual`). For Codex, plan runs `read-only`, bypass runs `danger-full-access`, the rest `workspace-write`. When a Codex turn ends with its sandbox having refused the work (a failed command or the agent's reply says `cannot enforce sandbox`, `Read-only file system`, `sandbox denied`, or a sandbox-blamed `Operation not permitted`; `hub/lib.mjs` `sandboxBlock`), the thread shows a card quoting that line with **Run again with full access**, which switches the thread to Bypass and asks again. Night threads get the card without the button.
- **Notes for the agent**: per thread, in the same settings panel: standing instructions (up to 2000 characters) such as "hints only, no full solutions". Every turn carries them, so they survive account switches and forks: Claude gets them in `--append-system-prompt`, Codex at the top of the prompt (`hub/lib.mjs` `withNotes`). The settings line shows **Notes** while they are set; clear the box to drop them. Up to 5 notes used in that machine's other threads show as rows under the box, newest first; tapping one fills the box for you to edit and save (`GET /api/notes/recent`, `hub/lib.mjs` `recentNotes`).
- **Approvals**: whenever Claude would ask permission (always in Ask me, for commands in Accept edits), `hub/mcp.mjs` (its `--permission-prompt-tool`, the hub's stdio MCP server) posts the request to the hub with a per-start token. The thread shows an Allow/Deny card, the phone gets a "needs you" notification, and the agent waits up to an hour. Stopping the turn or no answer counts as a deny. Codex has no prompts to relay.
- **Commands**: the **/** button in a thread's composer, or typing `/`, opens a panel.
  - **Quick actions:** Compact, Context, Usage, Review (`/code-review`), Fork thread and Ask about this thread. Fork makes a new thread with the history so far; its first turn gets a recap. Ask about this thread opens a new thread on the same machine in this repo, with the thread's title, id, record path (`~/.claude/hub/threads/<id>.json`), status and last account already typed, for questions like "why is this stuck".
  - **Every command:** the panel also lists every skill and command this machine's Claude reported, with descriptions. It's filtered as you type, and picking one fills in `/name ` for you to add instructions.
  - **How they run:** a message starting with `/` goes to Claude first thing in the prompt, so it runs as a command. Output that comes only in the turn's final result (like `/usage` and `/context`) shows in the chat. On Codex, `/skill-name` becomes "read that skill and follow it", and `/code-review` becomes a review prompt. Claude-only built-ins are hidden there.
  - **Where the list comes from:** it's cached from Claude's start-of-turn event in `~/.claude/hub/commands.json`. Until a turn has run, the skills folder stands in.
- **Tool calls**: each step opens to its command and output, an edit's diff, or the error. The agent's latest to-do list shows as a plan card at the top of the turn.
- **Questions**: Claude's AskUserQuestion goes through the same relay and becomes a question card: tap an option (several where it says Pick any) or write your own, then Send answer, or Skip to let it decide. The answers go back as `updatedInput.answers`, the format Claude Code expects. The phone gets a "Claude asks" notification.
- **New projects**: Projects tab → Start a project from a folder (or "New project from a folder…" in the new-thread project picker). Browse the machine's whole disk (every drive on Windows; hidden folders on request), use a folder as it is or make a new one, then Start project here. That runs `hub project <folder>`: `git init` (secret-looking files go into `.gitignore` before the first commit), a private GitHub repo via `gh` (untick it to stay local), the index (folders outside `~` are remembered in `~/.claude/hub/roots.txt`) and a graphify graph in the background. You land on a new thread in it. `hub project` and `hub graph <folder>` work from a terminal too.
- **Windows files on WSL**: on a WSL machine every turn's hub note (Claude's `--append-system-prompt`, the top of Codex's prompt) also says where the owner's Windows folders are (found once with `powershell.exe` + `wslpath`) and that a USB stick or other drive not under `/mnt` can be listed and copied with `powershell.exe` (`Get-Volume`, `Copy-Item`) without sudo (`hub/platform.mjs` `wslNote`). Other machines get nothing extra.
- **Files from the agent**: every turn gets the hub's `attach_file` tool (`hub/mcp.mjs`; Claude through `--mcp-config` plus a line in its system prompt saying the user can't see this disk, Codex through `mcp_servers.hub` with the tool pre-approved). The agent attaches reports, charts, CSVs, logs and changed files; they show as cards in the chat (images with a preview) that open in the file viewer or download. A copy is kept with the thread, so it still opens after the original moves. Folders, secret-looking files and anything over 50 MB are refused with a reason the agent sees. Files you upload open the same way.
- **Setup check**: each online machine on the Machines screen shows `hub doctor`'s result under its card: **Setup OK** in green, or **N setup problems** in warn yellow that opens to each failing check's detail and fix, plus **Fix with an agent** (the new-thread form on that machine, in this repo, with "Run hub doctor on this machine and fix each problem…" typed but not sent). It comes from `GET /api/d/<machine>/doctor` (`hub doctor --json`, read-only, kept 5 minutes, `?fresh=1` reruns it), fetched once when the Machines screen opens. A hub on older code shows no line. Its **Agent tools** check WARNs when claude, codex, graphify or agent-browser is behind its newest release (npm / PyPI, looked up at most every 12 hours and kept in `~/.claude/hub/tool-versions.json`; offline, it just skips the lookup), with the update commands as the fix.
- **Files (read-only)**: the **Files** tab (Files under the machine in the desktop sidebar) browses its whole disk, files included, with a filter and hidden files on request. Tapping a file opens a viewer: code and text with line numbers and a wrap toggle (first 1 MB), Markdown rendered or as source, CSV as a table, images (tap for actual size), PDFs, and Download for anything else. Secret-looking files (`.env*`, keys, `.ssh/`, credentials) need a Reveal tap. Files from disk never run in the app: raw bytes go out with a no-scripts sandbox and `nosniff`, and anything that isn't an image or PDF downloads. Each file has Download, Share (iPhone share sheet), Copy path, and Ask the agent (a new thread in the file's project with its path typed). Editing will add a Save to the same viewer.
- **Attachments**: images and any other file (PDF, CSV, code, zip; up to ten, 20 MB each), from the picker, by pasting, or by dropping onto the composer. Files keep their names under `~/.claude/hub/uploads/<thread>/`; the agent is told the paths. Tapping a file in the thread downloads it (always as a download, never opened in the app).
- **Dictation**: the mic button in a thread's composer and in the new-thread form types what you say into the box, live, so you can fix it before sending. Tap it again to stop. Typing, sending or leaving the app stops it too, and so do 20 seconds of silence. It uses the browser's speech recognition (Safari, Chrome, Edge; the button is hidden where there is none, such as Firefox), one utterance at a time with an automatic restart, because continuous mode repeats words on iOS. If the mic is blocked or Dictation is off in iOS Settings, a message tells you which one.
- **Images**: attach up to six from the composer or the new-thread form. The phone downscales them to JPEG; they're stored in `~/.claude/hub/uploads/<thread>/`. Claude is told the paths and opens them with Read; Codex gets them as `--image`.
- **Edit and Retry**: Edit on a sent message, or Retry on the last reply, drops that message and everything after it (kept in `threads/archive/<id>.rewound.jsonl`) and sends it again in a fresh session that gets a recap of the earlier turns. Files the agent already changed stay changed.
- **Change summary**: each turn ends with the files it changed in its repo (`git diff --numstat` against HEAD at turn start, plus new files), and whether `hub push` got them to the remote: Pushed `<sha>`, Not pushed, or Local only (no upstream).
- **Skill routing**: a global `UserPromptSubmit` hook tells every Claude session (terminal, both accounts, the app) to load `stack-router` first. Codex turns get the same instruction prepended. The skills each turn loaded show as labels under the agent's name. Per thread, **Skills: Manual** turns that off: the hook stays quiet (`HUB_ROUTING=manual`), Claude is told to use a skill only when you invoke it from the `/` menu, and Codex drops its stack-router line. New threads start with your last choice.
- **Updates**: the hub restarts itself when its own code changes on disk (an edit, or the hooks' `git pull`), once no turn or push is running, so a hub never keeps starting turns against files that moved. `hub/approve.mjs` stays as a stub of `mcp.mjs` for hubs still on older code.
- **Update waiting**: while new code waits on running turns, the app shows a dismissable note "Hub update ready. It starts when the running turn finishes (N running)." (`GET /api/version` reports `pending`, `waitingOn` and `pushing`), checks every 5 seconds instead of 20, and reloads once the hub has restarted.
- **Unattended by default**: new threads use `--permission-mode auto` (Claude) and `workspace-write` (Codex). Set `HUB_PERMISSION_MODE` in the unit to change the default.

Verified on dell-linux (2026-11-17), all with real CLIs except where noted:
- One thread ran personal → school → Codex → personal and kept its memory at every step.
- Stand-in `claude-personal`/`claude-school` scripts sent real-format limit events. The account fallback and the handoff lines worked, and Codex finished the turn.
- In the UI: the device list, accounts, a new thread, streaming output, the stop button state, and "Try again" on a limited account.
- `hub selftest` covers git sync and `hub/test.mjs`.

Not verified yet: proxying to a second hub (no other machine was online), and push notifications on a real iPhone (that needs the HTTPS step above).

## Open-source alternatives (not installed)

- **[Happy](https://github.com/slopus/happy)** (MIT): iOS/Android/web client for Claude Code and Codex, end-to-end encrypted, with push notifications ([App Store](https://apps.apple.com/us/app/6748571505)). `npm i -g happy-coder`, then run `happy` in this repo instead of `hub serve`. Pick it if you want Codex on the phone too, or don't want to depend on claude.ai Remote Control. Everything else here (index, graphs, sync hooks, CLAUDE.md routing) works unchanged, because it lives in Claude Code hooks rather than in the client.
- **ntfy** (Apache-2.0): plain push notifications from shell scripts. Already wired in as `HUB_NTFY_TOPIC`.

## Safety rails (deliberate)

- Auto-commit/push applies **only to repos whose origin matches `HUB_PUSH_ONLY`** (default `github.com/taxpet06/`). Lab/org/third-party clones are pull-only.
- A repo is skipped and reported, never committed, if staging would include `.env*`, keys, `*.pem`, `credentials.json`, `auth.json`, `*.sqlite`.
- Pull at session start is `--ff-only`. Push does `pull --rebase --autostash`. On conflict it aborts the rebase and reports. It never force-pushes.
- In the hub repo itself (public, and where threads with no project run), the auto-commit leaves out any **new** file outside `hub/ claude/ codex/ agents-skills/ bin/ graphify-out/ .impeccable/ .claude/`, top-level `UPPERCASE.md`, `*.sh`, `.gitignore`/`.gitattributes` (`PUBLIC_OK` in `hub/lib.mjs`). The rest still syncs; the held-back names go to `~/.claude/hub/failed`. Edits to tracked files are unaffected.
- Agents in no-project threads (not night threads) are told the folder is a public repo pushed after every turn, and to save the owner's own files under `~/hub-files/<topic>` instead.
- One global `flock`, so two sessions finishing at once just queue.
- Graphs for repos that don't already have `graphify-out/` go in `~/.claude/hub/graphs/` so they never appear in a repo's diff.

---

## The multi-phase build prompt

This is what was built. Hand it to an agent on a fresh setup, or to extend this one. Each phase lists its acceptance check. Status: **all phases done** (2026-11-17).

> **Goal.** Make `agentic-coding-setup` the single entry point for all coding on a machine. One Claude Code session opened from an iPhone in this repo must be able to work on any local project by name, understand it through its graphify graph, and leave every touched GitHub repo pulled, committed and pushed, with notifications, without the user ever naming a path or running git. Prefer native Claude Code features and existing CLIs over new services. Keep it to shell plus hooks, no daemon or database, and make it idempotent through `bootstrap.sh`.
>
> **Phase 1: Discovery (index).** Write `bin/hub scan`. Find every git repo under `$HOME` (prune dot-dirs, `node_modules`, `snap`; depth 6; nested repos and worktrees count). Write `~/.claude/hub/projects.tsv` as `name<TAB>path<TAB>origin<TAB>graph`, with name = path relative to `$HOME` so `grep` finds a project by any path fragment. `hub find <word>` greps it.
> *Accept:* scan finishes in under a second, `hub find battlefield` returns `Github/dali/3dbattlefield`, paths with spaces survive.
>
> **Phase 2: Understanding (graphs).** `hub scan --graph`. For repos with `graphify-out/graph.json`, run `graphify update <repo>` (AST, no LLM). Otherwise run `graphify extract <repo> --code-only --out ~/.claude/hub/graphs/<slug>` so nothing is added to the repo. The graph column points at whichever exists. Run it in the background from `tailscale_up`.
> *Accept:* every code repo gets a graph path. No new untracked files appear in any repo.
>
> **Phase 3: Routing (the abstraction).** In this repo's `CLAUDE.md`, add "Hub mode": project name → `hub find` → work there with absolute paths, load that repo's `CLAUDE.md`, query its graph before grepping, never run git by hand. `bootstrap.sh` writes a gitignored `.claude/settings.local.json` with `additionalDirectories: [$HOME]` so a session in this repo can edit any project.
> *Accept:* a session here, told "what does the scoring code in zigma do", answers from `zigma-points`'s graph without asking for a path.
>
> **Phase 4: Sync (always up to date).** Global hooks in `claude/settings.json`, so every session on the machine syncs, not just hub ones:
> - `SessionStart` → `hub hook-start`: print and clear queued sync failures (lands in context), then detached `hub pull` (`--ff-only`, every repo with an upstream).
> - `PostToolUse Edit|Write|MultiEdit|NotebookEdit` → `hub hook-touch`: record the edited file's repo per session.
> - `Stop` (every turn, so long-lived phone sessions still push) → `hub hook-stop`: detached `hub push` of the touched repos plus the cwd repo.
>
> `push` = owner allowlist → secret guard → `commit -m "auto-sync from <host>"` → `pull --rebase --autostash` (abort and report on conflict) → `push`. Failures go to `~/.claude/hub/failed` and to ntfy if `HUB_NTFY_TOPIC` is set. `hub selftest` must prove a change gets pushed and a `.env` never does.
> *Accept:* `hub selftest` passes. Editing a file in an owned repo from a session puts an `auto-sync` commit on GitHub within seconds of the turn ending.
>
> **Phase 5: Phone (iOS + notifications).** Use Claude Code's native `claude remote-control`, which drives local sessions from the Claude iOS app with push notifications. `hub serve` starts `claude-personal remote-control --name hub --permission-mode auto` in tmux session `hub`, in this repo, and is idempotent. `tailscale_up` calls it. Document Happy as the open-source client alternative and ntfy as the open-source notifier.
> *Accept:* after `tailscale_up`, the Claude iOS app lists session "hub" under Code. A finished task sends a push notification.
>
> **Phase 6: Portability.** `bootstrap.sh` installs `hub`, warns about missing `jq` and `tmux`, writes the local permission file, runs the first `hub scan`. README gets a row. Hook paths use `/home/petros/`, which bootstrap already rewrites to `$HOME`.
> *Accept:* on a second machine, `git pull && ./bootstrap.sh && tailscale_up` gives the same phone experience with that machine's repos.
>
> **Later, only if needed:** a cross-repo graph (`graphify merge-graphs`) once projects start depending on each other; per-repo locks if the global lock ever queues noticeably; a Happy-based `hub serve --happy` if you start using Codex from the phone.
