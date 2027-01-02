# Hub internals

**Agents: don't read this whole file.** Run `grep -n '^## ' docs/hub-internals.md`, then read only the section for the feature you are changing.
Section names match the headings in [HUB.md](../HUB.md), the owner's guide. That file says what a feature does; this one holds how it works: function names, file formats, API routes, prompts, matching rules, tests.

When you change a feature: what the owner sees or does goes in `HUB.md`, everything else goes here under the same heading. One fact per bullet. Both files are public: no names, employers, addresses or real thread text.

Paths without a folder are in `hub/`; `status.js`, `app.js` and `sw.js` are in `hub/public/`.

## Overview

- On desktop (1000px and wider) the open screen sits beside the sidebar.
- The sidebar repaints on every thread change. Its header (Menu, Hub, New thread) and its rows are kept between repaints, so keyboard focus stays; only the account meters are drawn again. `app.js` `paintSide`, `keptList`.
- Markdown (replies, files, the report PDF): a `<word in angle brackets>` that isn't a formatting tag is shown as text (`status.js` `placeholders`); the sanitizer used to drop it, so "in <project>" lost its last word.
- The time zone list on Night is worked out when it is first opened (`picker` option `all`), not on every visit: 400+ zones took half of that screen's start on a slow phone.
```
iPhone (Home Screen PWA, https://<machine-a>.<tailnet>.ts.net)
  │  tailscale serve (HTTPS, stamps your tailnet login)
machine-a: hub-agent (hub/server.mjs, :7787, loopback + tailnet IP only)
  ├─ /api/d/<machine-a>/...  → runs here
  └─ /api/d/<machine-b>/...  → proxied over the tailnet to machine-b:7787 (peer checks `tailscale whois` = same owner)
```

- **Devices**: `tailscale status` lists peers; any peer answering `:7787/api/info` is a hub. Offline hubs stay listed with their last state.
- Checked with real CLIs on one Linux machine (2026-11-17), except where noted:
  - One thread ran personal → school → Codex → personal and kept its memory at every step.
  - Stand-in `claude-personal`/`claude-school` scripts sent real-format limit events. The account fallback and the handoff lines worked, and Codex finished the turn.
  - In the UI: the device list, accounts, a new thread, streaming output, the stop button state, and "Try again" on a limited account.
- Not verified as of that date: proxying to a second hub (no other machine was online), and push notifications on a real iPhone (that needs the HTTPS step in HUB.md).

## Use it

- On Windows, `bootstrap.sh` installs Node, Claude Code, uv and Tailscale with winget/PowerShell, and writes `.cmd` launchers too.
- `hub app` on Linux: systemd user service `hub-agent` plus `tailscale serve`. On Windows: logon task `HubAgent`, hidden.
- `tailscale_up` runs `hub app`, `hub serve` and the background graph refresh.
- `bootstrap.sh` on Windows needs Git Bash because Claude Code needs Git for Windows anyway.

## Commands

- `hub` is `hub/cli.mjs`.
- State lives in `~/.claude/hub/`:
  - `projects.tsv`: the index.
  - `threads/`: one record per thread, `threads/<id>.json`.
  - `accounts.json`: limits and usage.
  - `push.json`: VAPID keys and phone subscriptions, mode 600.
  - `failed`: sync problems, shown to the next session.
- `hub selftest` covers git sync and `hub/test.mjs`.

## Navigation

- Accounts, Night and Files point at the open machine, or else the last one you opened.
- The last section is localStorage `hub.last`, per device and per address the hub is opened at. `route` saves it, and `restoreScreen` puts it back before the first screen is drawn, only when the app opens without a `#` address. A reload, a notification or a link keeps its own address.
- `sectionOf` in `app.js` decides what may be saved, and checks the saved value again on start: Machines, Threads, Projects, Settings, Learning, and a machine's Threads, Projects, Accounts, Night (with `key`) and Files. Anything else (a thread, a file, a form, a card review, Memory) leaves the section before it. A damaged value gives Machines.
- No project is ever in a saved address: only the new-thread form carries one. Files reopens its folder from `hub.browse.<machine>`.
- A night's preview (`/preview/<key>/`) shares the storage, so it neither reads nor writes `hub.last`.
- `screens.test.mjs` checks what comes back and what doesn't, `open.test.mjs` the same without a network.
- Tapping anywhere else, or Escape, closes the menu.
- Drag a bubble and let go, and it springs back with a wobble.
- The Machines cards are kept between updates (`home`, `keptList`): only the inside of a card is swapped, so keyboard focus and a tap survive a number that moves.
- The logo is drawn to match the theme. While the menu is open the rest of the app dims.
- The further you pull a bubble, the faster it springs back. The jelly wobble is played by the browser itself, not by JavaScript.
- `hub/perf.test.mjs` opens and closes the menu in every theme at phone size on a 4x slower CPU and fails on a long frame gap.
- In the same pass it drags a bubble and fails when JavaScript changed a scale, blur or shadow on one element more than 3 times. That per-frame redraw lags on iPhone but a desktop browser hides it (DESIGN.md, Motion).
- iPhone Home Screen app (`shell` in `app.js`, `:root.shell` in `app.css`): iOS 26 can leave anything pinned to the bottom of the screen mid-screen after the keyboard closes (WebKit 300523). Moving the bar back and nudging the scroll both failed on the owner's phone (2026-12-29), so nothing there is pinned to the screen any more.
  - `<body>` is as tall as the screen (`100lvh`, or the tallest height seen since the app opened, sessionStorage `hub.tallest`). While the keyboard is up it is as tall as what is left above it (`fitShell`).
  - The screen scrolls inside `.page`. The message bar, Jump to latest, notices and the update note are `position: absolute` at the bottom of `<body>`.
  - In `app.js` scroll with `page` (`page.scrollTop`, `page.scrollTo`), never `window`: it is `.page` there and the document everywhere else. A new bar at the bottom of the screen goes in the `:root.shell` list too.
  - No simulator here: `screens.test.mjs` fakes what iOS reports and measures where the bar lands.

## Themes and motion

- Every row in Settings shows a small picture of its theme. The logo, the tab icon and the strip behind the desktop app's window controls follow the theme.
- Settings are kept in the browser, per address: `<machine>.<tailnet>.ts.net`, `hub.<tailnet>.ts.net` and localhost each remember their own.
- **Match this device** is the default on a device that has never picked a theme. It switches the moment the system does, tab icon and window-controls strip included.
- Its light and dark pair starts as the device's current theme and its twin (`TWINS` in `app.js`), else Default light and dark.
- Theme looks:
  - Aero: Frutiger Aero, sky and bubbles behind frosted glass, glossy gel buttons.
  - DORFic: Aero's future-industrial subgenre. Warm frosted glass over a technical grid and orange light ribbons, orange gel buttons, a chrome-and-charcoal logo with a glowing core, glossy hexagon section bubbles. DORFic dark: smoked glass on a near-black grid, the orange ribbons as the light.
  - Sumi and Sumi dark: ink on warm paper, the logo a vermilion seal.
  - Orrery: hairline orbits around a warm sun, on midnight ink.
  - Kintsugi and Kintsugi dark: white or cobalt porcelain mended with gold, the logo cracked and repaired too.
  - Banknote and Banknote dark: a slowly turning engraved rosette on mint paper, and the same note glowing under a UV lamp.
  - Vitrail and Vitrail dark: a stained-glass window. By day its coloured light drifts slowly across a pale wall; after dark the window itself is in view and a lamp behind it brightens and dims. Text that sits straight on the background gets a soft edge of the page colour, so it reads over any pane. Each section bubble takes its glass colour from its place in the menu.
  - Metro and Metro dark: a transit map. Every section is a line with its own colour (`--l1` to `--l7`, in menu order). `paintNav` in `app.js` writes the open section to `data-nav` on `<html>`, which sets `--line`: the title's underline, the bottom edge of buttons, the sidebar's edge. In the menu the sections are stations on their own lines. The map behind the cards is drawn at a fixed size from the bottom right corner, so the interchange shows on a phone too, and the trains (`body::after`, `:root::before`) are placed by the same offsets: move one and you move the other. A new section needs a colour and a `data-nav` rule.
  - Koi and Koi dark: a garden pond from above, by sun and by moonlight. Three fixed layers: the tails (`:root::before`), the fish (`body::after`), then the surface with pads, ripples and light (`body::before`), so the koi pass under the pads. Both fish are in one drawing, on one circle, with their tail roots level with its middle: `rotate` swims them round and a small `skewX` sways them (more for the tails), so nothing is repainted. Keep the tail roots on that level if you redraw them, or the tails come loose. Cards are 90% opaque so a koi shows faintly under them. In the menu each section is a lily pad and the open one is a lotus.
  - Calibre and Calibre dark: the inside of a mechanical watch, in bright steel and gold or blackened steel and rose gold. Four fixed layers, bottom up: the great wheel (`:root::before`), the second wheel (`#app::before`), the steel plate with openings cut in it, its bridges, jewels and screws (`body::before`), then the balance (`body::after`). Everything is placed from the bottom right corner in plate units (`--x`, `--y`, `--w`) times `--k`, so to resize the whole watch change `--k` only: the plate drawing and the wheels move together. The wheels have 60 and 30 teeth, so one step is 6° and -12° (`--tooth`); `cal-train` steps both by one tooth each `--beat` and repeats after 12, a whole number of spokes on both. The balance starts half a beat early, so it passes its middle as they step. Only `rotate` moves. In the menu each section is a gold wheel and the open one holds the ruby.
  - Jacquard and Jacquard dark: a silk loom weaving brocade along the bottom of the page. Four fixed layers, bottom up: the cloth (`:root::before`), the page with its warp threads, which covers the cloth above `--fell` (`body::before`), the reed (`#app::before`), then the shuttle with its thread (`body::after`). `--cloth` is one repeat of the pattern as a small PNG, 64 by 96 threads at 3 px each, so one `--beat` moves the cloth 3 px and it repeats after 96 beats. The cloth has two animations: `jac-count` steps its `translate` by one thread a beat and `jac-step` eases that step with `transform`. Keep `--fell` a whole number of threads (a multiple of 3 px), or the cloth's edge cuts a thread. Only `translate`, `transform`, `scale` and `opacity` move. Pages get extra room at the end so the last card stops above the cloth. The three punched cards under a title spell HUB, one letter a card, eight holes each. In the menu each section is a bobbin (`--c` is its silk) and the links are twisted yarn: the dash length in `path.flow` must fit `orbit-flow` a whole number of times.
  - Papercut and Papercut dark: a hole cut through six sheets of coloured paper, down to a paper sun. The dark one turns the stack over, night on top and light at the bottom. Five fixed layers, bottom up: the bottom colour with the sun (`:root::before`), the two lowest sheets (`#app::before`), the paper plane (`body::after`), the next two sheets (`body::before`), then the page itself with the sheet under it (`:root::after`), which holds still. So the sun shows only through the lowest hole and the plane passes under the upper sheets. `--sheets-a`, `--sheets-b` and `--sheets-c` hold two sheets each, with their shadows drawn in. The drawing is 960 by 680 units of `--k` and hangs 60 past the right and bottom edges, so a drifting sheet never shows its end: keep any drift well under 60. Only `translate`, `transform`, `rotate` and `scale` move. The page's paper is `--paper` and its grain is laid over everything in `:root::after`; the two average out to exactly `--bg`, which the bar and the window-controls strip use, so change one and measure the other. Having `--grain` gives it the Texture setting. A conversation is plain `--bg`. In the menu each section is its own hole in a disc of paper, and the open one holds the sun.
  - The full list is `THEMES` in `status.js`.
- Settings pictures show the page colour, a panel with the accent colour, and the logo. They are read from the list in `app.css` when Settings opens (`themeSwatches`), so all of them show at once without loading a theme's file.
- **One file per theme**: `themes/<name>.css` holds a theme's rules and its `@keyframes`, for all its shades. `app.css` holds what every theme shares, Default dark and light, and one line per theme with its `--bg`, `--panel`, `--accent` and `--logo-*`.
  - At the start the first script in `index.html` picks the theme, then writes the links to `app.css` and the theme's file into the page. Written that way, both hold back the first paint and download side by side, and the theme comes last, so it wins ties. The script tag's `data-href` gives the address of `app.css`: `sw.js` rewrites it to the saved copy's `/@<code>/`, and the theme's address is made from it, so the two are always from the same version.
  - A theme whose file doesn't arrive at the start gives the default look. `app.js` tries once more, then says so. A stored theme that no longer exists gives the default look too.
  - A switch, from Settings or by the system, waits for `hubLoad(k)` and only then changes `data-theme` (`showTheme` in `app.js`). The newest pick wins. If the file fails or takes over 10 seconds, nothing changes, nothing is saved, and a note says so.
  - Files of themes shown earlier stay in the page. Each only touches its own `data-theme`, and `smoke.test.mjs` checks that and that no two `@keyframes` share a name.
  - Every theme's file is in the saved copy (`FILES` in `sw.js`), so switching works offline. An update asks about each one and gets a 304 for those that didn't change.
  - A tie between two rules goes to the later one, so a theme's rules must not move ahead of shared ones they used to follow, or the other way round. When the files were split, one block mixed both (DORFic's phone file buttons, under 380 px) and was cut in two. Everything else kept its order wherever two rules weigh the same.
  - Measured 2026-12-30, phone size, CPU 4x slower, 5 Mbit/s with 40 ms each way, middle of 7 to 13 openings. Styles are the compressed bytes the page itself waits for:

    | | Styles before | after | First paint before | after |
    |---|---|---|---|---|
    | First visit, Default dark | 127 KB | 27 KB | 0.99 s | 0.77 s |
    | First visit, Riso | 127 KB | 31 KB | 0.72 s | 0.40 s |
    | First visit, Papercut | 127 KB | 39 KB | 0.72 s | 0.43 s |
    | First visit, Koi (the biggest) | 127 KB | 50 KB | 0.72 s | 0.44 s |
    | First opening after an update that adds a theme, Riso | 279 KB (all files) | 195 KB (all files) | 0.93 s | 0.82 s |
    | From the saved copy, Default dark | 0 | 0 | 0.27 s | 0.25 s |
    | From the saved copy, Riso | 0 | 0 | 0.15 s | 0.15 s |
    | From the saved copy, Koi | 0 | 0 | 0.16 s | 0.16 s |

    Opening from the saved copy, the everyday case, is not faster: nothing was downloaded there before either. The gain is after an update and on a new device.
    An update asks 15 more small questions (one per theme file). Over HTTP/2, as `tailscale serve` speaks, they travel together. Over plain HTTP/1.1 they cost as much as the smaller download saves (1.05 s before, 1.10 s after).
- **New** marks a theme until you leave Settings. The first visit marks nothing.
- Every theme paints the strip behind the window controls in exactly its own top-edge colour, so the controls blend in.
- Motion: the Windows setting is Settings → Accessibility → Visual effects → Animation effects.

## What every machine shares

- Everything here works on any address, shared or not.

## What the hub remembers

- The notes are `~/.claude/hub/memory/notes.md`. Settings shows one card per section: Preferences, Decisions, People and projects, Open threads.
- Deleting a line writes a temp file, then renames it. If the night shift rewrote the file meanwhile and the line is gone, it says so.
- **Pick up** opens the source thread when it's still on that machine, else the new-thread form with `Let's pick this up: <line>` typed but not sent.
- It shows the machine you last opened, else this one. The chips are the ones Threads and Projects use.
- `GET`/`DELETE /api/d/<machine>/memory`; `lib.mjs` `parseNotes`, `dropLine`.
- **Old threads**: `cleanupPeriodDays` in `claude/settings.json` ([docs](https://code.claude.com/docs/en/settings-reference#cleanupperioddays); default 30, minimum 1). Claude Code deletes older session transcripts (`<config>/projects/<slug>/<id>.jsonl`) in the background after a session starts, without a message.
  - With the transcript gone, `--resume` fails and `runProvider`'s `noSession` branch starts a fresh session from `lib.contextFor`: about the last 24,000 characters.
  - One value covers every account, as `prepareProfile` links (Windows: copies) `~/.claude/settings.json` into each profile. It reaches a machine through `bootstrap.sh`, which the hub runs by itself except on Windows (see Same setup).
  - `capture.sh` copies the live file back whole, so running it before `bootstrap.sh` would drop the key; a test in `test.mjs` fails then.

## What you use

- The fixed feature list is `FEATURES` in `status.js`. `used('id')` in `app.js` adds one.
- Stored for 60 days in `~/.claude/hub/used.json` through `/api/used`, on the machine serving the app. Settings shows that machine's own counts.
- The night machine reads the others with `GET /api/used?raw=1` (`usedRaw`: `on`, `since`, `known`, `days`; ids and numbers only; the same access check as every other route). It asks when a night starts and again just before a Find improvements step (`askPeersUsed`), and waits 4 s at most.
- `checkUsedRaw` checks an answer: listed ids, whole numbers, real dates no later than tomorrow, at most 60 days. Anything else is ignored whole, also from a hub too old to know `raw`.
- The last good answer per machine is in `~/.claude/hub/used-peers.json` (`usedKeep`), so a machine that is off still counts. An answer with counting off, or without counts after Clear, deletes that machine's copy. Days older than 60 go too.
- `usedMerge` adds this machine and the copies up per day and feature, with the earliest `since` and the earliest `known` date per feature. Counting switched off on the night machine: no note at all.
- Once 7 of the last 30 merged days have counts, the Find improvements prompt gets the most used and the unused features (`usedNote`).

## Night shift (work while you sleep)

- Task order: Up next for tonight, Repeating, then the built-in steps.
- **Side by side**: `lib.mjs` `nightPick` allows one step per repo (its steps share one worktree and branch) and one per account. `server.mjs` `nextStep` starts all that fit on each tick. Until December 27, 2026 it was one step in total, so one 2-hour step left the other accounts idle.
  - A step tied to one account needs only room there, not an idle account. Otherwise the other steps could keep it out all night.
  - Codex gets a step only when both Claude accounts are busy or out, so it takes a third project.
  - Another round of ideas starts when the hub repo is free and an account is idle, even while another project's step runs.
  - Each worktree's agents get their own `AGENT_BROWSER_SESSION`, so two steps never drive the same browser.
  - A step's usage counts only the accounts it ran on.
- No step starts in the last 40 minutes before wake-up. Once nothing runs any more either, the night ends right there (`nextStep`), so the report and the merge check don't wait for wake-up.
- **Remember what it learned** writes `~/.claude/hub/memory/notes.md`, turns it into `~/.claude/hub/memory/graphify-out/graph.json`, and merges that with each project's graph into `~/.claude/hub/memory/everything.json`.
- The merge leaves out the home-folder row of `projects.tsv` (mostly plugin code) and any graph over 50 MB, so queries stay fast and land on the notes. `.night/memory.md` names what was left out.
- Every Claude and Codex thread is told to ask the notes graph before asking the owner again, and the merged one only for questions that also need project code.
- Step threads belong to the project `<repo> · night`.
- Editing a task is `PATCH /api/night/tasks/<id>` or `/night/recurring/<id>`. Every field is checked before any is changed (`server.mjs` `nightApi`), so a refused edit leaves the whole task as it was, in memory and in `night.json`.
- Built-in step prompts are `STEPS` in `server.mjs`.
- **Hunt bugs and slow spots** ends with a second look at its pictures (`PICTURE_REVIEW` in `server.mjs`): one separate agent, one round, at most 8 behaviors, only with more than 20 minutes left. It runs inside the step, so the step's own time limit and account pay for it; nothing new is installed or scheduled.
  - The reviewer gets one sentence per behavior (what should be true) and the before and after pictures, not the diff, the cause or the hunter's opinion. It answers `PASS`, `FAIL` or `CANNOT TELL` with what it saw and in which picture.
  - What a still picture can't prove, such as a streamed reply leaving the scroll position alone, needs an interaction check in the running private copy with the measured numbers. Without it the answer stays `CANNOT TELL`.
  - The prompt names both ways to start an agent (Claude Code's Agent tool, Codex's `spawn_agent`), because another account may carry the step on. No such tool, no answer in 10 minutes, a missing picture or too little time: the hunt finishes without it and says which evidence was unavailable.
  - The private copy has its own `HOME` and a fake `tailscale` that calls the machine `demo-hub`, so no real account, project or machine is in a picture.
  - Results are in `.night/review.md`, which `finishStep` copies to the night's folder like `research.md`. Nothing goes to GitHub.
  - Last night's pictures come from the newest night that has hunt screenshots (`hasHuntShots`). A night whose hunt failed has an empty `shots/`, and was picked before. With none at all, the prompt says so.
- Upkeep diffs each npm package before installing or bumping it and records what it inspected in `.night/upkeep.md`.
- **Update dependencies and skills** compares each skill with its original GitHub repo and never runs `npx skills add` or `npx skills update`; **Look for new tools** is told that skills.sh rankings, install counts and audit badges are not evidence of quality. Fake skills topped that site and passed its audits in December 2026. Daytime threads get the same from "Installing skills" in `claude/CLAUDE.md` and `codex/AGENTS.md` (keep the two the same; a test compares them). It is there and not in `agents-skills/find-skills`, because the nightly update replaces that with the author's copy.
- **Temporary folder**: every turn of a night's threads runs with `TMPDIR` (on Windows also `TMP` and `TEMP`) set to `<system temp>/hub-night-<key>`, for Claude and Codex, so clones and scratch files don't pile up in `/tmp`. The step prompt says so. Daytime threads keep the machine's own.
  - `runProvider` makes it (mode 0700) when it is missing, so a night thread carried on by hand gets it again.
  - It is deleted when the report is written and the merge check has finished. `pruneNights` (a minute after a start, when a night starts, and every 6 hours) deletes what a crash or a carried-on thread left.
  - After 30 days, finished night threads are moved to `threads/archive/` too, unless they are running, queued, waiting on the owner or were continued by hand. The thread list and report links then use the existing archived-thread screen; uploads are untouched.
  - It is never deleted while a turn of that night runs, and only when `lib.nightTmpOk` agrees: exactly that path, a real folder and not a link, owned by this user. A failed delete is logged and stops nothing.
  - **Codex's browser and npm**: Codex's sandbox may write to this folder, but not to `/run/user/<uid>/agent-browser`, `~/.agent-browser` or `~/.npm`. So a Codex turn of a night also gets `AGENT_BROWSER_SOCKET_DIR` (`.ab`), `AGENT_BROWSER_SCREENSHOT_DIR` (`.shots`) and `npm_config_cache` (`.npm`), all inside it and mode 0700 (`nightTmpEnv`). The sandbox mode and its writable folders are unchanged. Claude turns aren't sandboxed and don't get them, nor do daytime threads. No usable night folder: none of the three.
  - Before the folder is deleted, `closeNightBrowsers` runs `agent-browser close --all` with that socket folder, because a browser whose socket is gone can't be reached any more. It closes nothing else, and never follows a link. A browser that doesn't answer within 30 seconds is logged and ends by agent-browser's own limit, an hour without use.
  - On Linux the sandbox ends every process when a shell command ends, the browser too: a page opened in one command is gone in the next, and a screenshot then shows a blank page. So the prompt tells a sandboxed Codex night turn to open, act and take the screenshot in one command.
  - Only the machine's real hub does any of this. A private copy leaves `TMPDIR` alone, since it could share the key and the temp folder with the real night.
  - Keep the name short: Chrome puts a socket in it, and those paths stop at about 100 characters.

### Up next and Repeating

- A failed task keeps everything in `night.json`, plus `night` (the night it failed in) and `failedWhy`: the first sentence of its step's summary (`lib.mjs` `failedWhy`). For tasks that failed before January 2, 2027 the real hub fills `failedWhy` in from that night's `run.json` when it starts.
- `GET /api/night` sends them apart, as `failed`. `tasks` still holds only waiting and running ones, and both counts (`N up next`, the one after a project's name) leave failed ones out.
- `lib.mjs` `failedTasks` hides one when a later task is waiting, running or done and has the same title for the same project, or the same yes-line (`sameLine`). A hidden one can't be tried again either.
- **Try again** is `PATCH /api/night/tasks/<id>` with `status: "queued"`, the only status it takes. The body is read before the task is looked up, so two taps at once can't both find it failed; the second changes nothing. The task counts as added now (`at`) and goes through `putTask`, which also adds it to a running night.
- **Remove** is the same `DELETE` as for a waiting task, so an agent's idea counts as turned down.
- In the app both show at once (`settleFailed`) and roll back when refused. A second tap within half a second is ignored, because the next row slides up under the finger.
- `rescueTasks` runs at the top of `startNight`, only on the real hub. A failed task whose step's last turn is `neverStarted` or `lostConnection` is queued again and gets `rescued: true`, which stays on it, so it happens once. With its run or thread gone, or the thread archived, it stays failed.
- The ideas step hears about failed tasks in a sentence of their own (`failedNote`, up to 1300 characters), not under "already built or queued".
- The report's own **Try again** keeps its rules. If Up next ran the task again in that same night and it finished, `requeue` takes the words `trimTasks` cut back from the step.

### Night tasks from a thread

- Daytime Claude and Codex threads have two tools (`mcp.mjs`): `night_tasks` reads this machine's lists, `add_night_task { task, when, project?, replaces? }` adds to them. Night steps don't get them and are refused.
- `when` is `once`, `every night` or weekday names, separated by commas or as a list (`lib.mjs` `nightWhen`). `project` defaults to the thread's own, and one that isn't on this machine's list is refused rather than moved; `hub` is the hub repo.
- `night_tasks` answers with id, title, project, when it runs, paused or not, and whether the night shift is on. An Up next task whose title is cut also has its whole text, so an agent that replaces it can keep its words.
- `POST /api/night-tasks` and `POST /api/night-task` (`server.mjs` `nightTool`) take the same per-start token as `attach_file`, only from a running turn, at most 3 lines per turn.
- One set of rules for the Night tab, **Do it tonight** and the tool: `taskText` (4000 characters), `addTask`, `putTask`, `dropTask`, `addRecurring`, `dropRecurring`. So a task added while tonight is running joins tonight the same way.
- Already there means the same words for the same project: waiting in Up next, repeating (on any nights, paused or not), or for a `once` task, repeating tonight. Nothing is added, and the line says so without **Undo**.
- `replaces` is the id of a waiting one-off task. It is dropped only after the repeating one is saved, and keeps its account. The whole old task is kept on the chat line.
- **Undo** is `DELETE /api/threads/<id>/nighttasks/<line id>`: only the task that line added, and a replaced one goes back to its old place. A task that is running or has run is refused.
- With the night shift off here nothing is added; the answer names the machine that has it, found in the same machine list as **Do it tonight**.

## Which nights

- With no nights chosen, a task runs every night.
- At least one night always stays on.
- **Start now** follows the same evening rule.
- Changing a repeating task's nights during a night adds it to or takes it off tonight's list. For a built-in step, as with its switch, it counts from the next night, except that extra Find improvements rounds stop at once.
- The line also says `Next: Saturday night` when the task isn't due tonight. Several days read `Mon, Wed, Fri`; one reads `Saturdays`.
- The on/off switch keeps the chosen nights.
- A night belongs to the evening it starts in, in the night's time zone. One that starts before noon counts as the day before.
- Saved in `night.json` as `days` on a recurring task and `settings.days` by built-in kind, 0 (Sunday) to 6. The API refuses anything else.
- `lib.mjs` `eveningOf`, `checkDays`; `status.js` `dueOn`.

## Ready for tonight?

- **Check again** reruns it.
- Checks: switched on here, the times, room and sign-in on each account, agent-browser, free disk space, what's queued (only what is due tonight), whether the hub repo can pull its updates.
- **Stays awake** says what keeps the machine awake tonight.
- **Closing the lid** (Windows and WSL) says whether closing it while plugged in would put it to sleep, with the setting to change. From `powercfg /qh`, read at most every 5 minutes.
- **Claude starts** is the result of the test before bedtime, once that has run.
- **Jobs that can't run** (`lib.mjs` `cantRun`, `cantRunText`): waiting one-off tasks and the repeating ones due that evening, grouped by the account they are set to, when that account is signed out (`signedOut`, the test Coming up uses), no longer on this machine, or its sign-in ends before the night starts.
  - An account that hasn't answered yet, or a logged-out Codex, is unknown and never listed. A task without an account never counts.
  - The check `jobs` has `signIn: [{ account, command }]`, drawn with the same box as in Accounts. While it is there, the account's own row leaves the renew command out.
  - `GET /api/night` has `signedOut` on each of its `accounts`, for the small line on a task. When that changes, the app asks for the check again.
- `GET /api/night/check`. It waits for the first look at the accounts after a start.

## Test before bedtime

- An account that is only out of usage isn't a failure.
- Once per night, 45 minutes before a scheduled night: one real request (Haiku, one word) per logged-in Claude account.
- It loads your user settings with their hooks off, so a broken settings file shows up. Any answer counts.
- Kept in `night.json` as `bedtime`, so a restart doesn't repeat it. `server.mjs` `bedtimeTest`.
- After the test the same function looks for jobs that can't run (`cantRun`, above) and sends one notification for all of them. If no Claude account started, only the older message goes out.
  - `bedtime.told` is `{ <account>: true }`, or the end date for a sign-in that is about to end. It is carried from night to night and saved before sending. A notification goes out only when an account isn't in it yet.
  - `checkProviders` takes an account out once it is signed in, with another end date than the one told. A check without an answer changes nothing.
  - Nothing is sent where the test itself doesn't run: a private copy, a machine without Claude accounts, or Windows when Claude only starts through `cmd.exe`.

## When Claude can't start

- Both failed steps go back in the queue. Every 20 minutes it tries one step. A single odd failure stays a failed step.
- The pause is in `run.json` (`blocked`), so it survives a hub restart. Stop still works.
- If Claude never starts, or no try fits before 40 minutes to wake-up, the report's reason is `Claude couldn’t start: <error>` and the steps stay queued for the next night.
- `lib.mjs` `neverStarted`, `sameError`.

## When the internet goes

- `lib.mjs` `lostConnection` reads only a failed turn's last error note: the known texts of Claude and Codex, or a network code such as `EAI_AGAIN`. Tool output and the agent's own text never count, so a job that met a dead website is an ordinary failure.
- Why not `neverStarted`: both agents also print the error as normal text, so the turn looks as if it got going. On December 31, 2026 and January 1, 2027 that burned almost the whole list.
- `finishStep` checks it before the two-in-a-row rule. If the hub can't connect either, `run.json` gets `blocked: { offline: true, error, since }`. That survives a restart, and nothing else a step running beside it does ends it.
  - No work in the thread yet (`didWork`): `requeue`, as new.
  - Some work: `putBack` commits it, puts its task back in Up next and keeps `threadId`. `dropped` on the step makes `startStep` say that the connection dropped. A step whose accounts all ran out goes through `putBack` too; before, its task stayed `running` and was lost if no account came back that night.
  - The last short turn (`wrapUp`): the step keeps its result and only the rest waits.
- `nextStep` then sends one `HEAD` request to `https://api.anthropic.com` a tick (a minute), with no data and a 5 second limit. Any HTTP answer means online. `HUB_ONLINE_URL` points it elsewhere, for tests. No agent is started to find out.
- If the hub can connect while a step fails this way, it is that agent's own fault. The step is tried again at once, and the second time (`lost` on the step) it is an ordinary failure, so a fault only Codex has can't loop.
- Nothing new starts later than 40 minutes before wake-up, as always. Steps still queued then are `skipped`, and their tasks stay in Up next.
- `offline: [{ from, to }]` in `run.json` keeps every time it was gone. `offlineWhy` turns them into the report's reason, naming the longest one. `nightTrouble` puts it in the morning notification only when a step was `skipped`.

## Stays awake

- It never changes a power setting.
- Windows and WSL: a hidden PowerShell that calls `SetThreadExecutionState`. Linux: `systemd-inhibit`. macOS: `caffeinate`.
- It stops when the night ends, is stopped, or the hub stops, and starts again if the hub restarts mid-night.
- `platform.mjs` `awakeHelper`.

## Quiet

- The only notification besides the morning report is the warning before bedtime that Claude can't start.
- **The morning report's text** is `lib.mjs` `morningNote`, which only turns facts into words. `server.mjs` `morningText` collects them when `nightTick` sends it:
  - Due: open Coming up lines (`upcomingOpen`) up to today in the night's zone, plus the hub's own sign-in lines (`signInLines`) due by then. Lines due today come before overdue ones, which are then only counted. Only this hub's list is read.
  - Needs you: `forYouOpen`, the same rule as the report's rows (`app.js` `isOpen`), minus lines that match a due one (`upcomingTwin`). Loose ends of earlier nights aren't counted.
  - The machine's name is added when `hubs.json` has another hub from the last 60 days, also when that one is off.
  - About 150 characters: only the reason and the first due line are cut, at a whole word, so the counts always fit.
  - It says nothing about merging, because the merge test is still running then.
- `notified` is saved in `run.json` before it is sent, so a restart never sends it twice. If the text can't be made, it still goes out as `It is ready to read.` A private copy of the hub never sends it.

## Usage

- A night step without its own account goes to the idle Claude account with the least of its week used (`lib.mjs` `nightPick`), unless that one is at 90% of its 5-hour window. Codex still comes last.
  - The school account never reports a weekly reading, so it counts as 0 and goes first whenever it is idle.
  - The choice is made once, when the step starts. A running step moves only when its account runs out, and then `runTurn` uses the daytime order.
  - Why: replaying the six nights from December 23 to 29, 2026, personal's share fell from 1,582 to 838 minutes. Before, personal went first while school sat idle.
- With every account capped, the night stops early if no reset comes before morning.
- A task that requires one account runs only there. Other steps go first while that account is full, and it starts as soon as the account resets.
- If it never gets room, the report shows it as waiting for that account and it stays queued for the next night.

## Nothing lands on main by itself

- Worktrees are under `~/.claude/hub/night/<date>/work/`, on the branch `night/<date>`. `hub push` leaves both a linked worktree and any `night/*` branch alone (`neverPushed` in `platform.mjs`).
- Per repo, a new night starts from the newest earlier night whose work isn't in main yet, with main merged on top, so it also has what the owner did since. Merged and squash-merged nights are skipped.
- The report (Night tab and PDF), the review thread and the night's agents are told about the included night. After the newer night is merged, the older report says `Already merged`. Merging the older one first works too.
- If the older night clashes with main, or git fails, the new one starts from main and the line says why.
- Keep switches and commit ranges cover only the new night's own steps. Steps switched off in the older night don't carry over.
- `run.json` records it under `included`. A private copy of the hub always starts from main.

## Morning report

- Night integrity checks include the same removed-row notice, so data loss is visible in the report without blocking or undoing the step.
- A failed step in the latest unmerged report can be requeued with `POST /api/night/retry` using its existing `key` and `id`. The route keeps the first failure, requires the real hub and the existing worktree, and refuses archived, merged, switched-off, committed, missing or busy work.

- **Time limit**: a turn is killed after `TURN_TIMEOUT` (120 minutes, `HUB_TURN_TIMEOUT_MIN`), in `runProvider`. `runTurn` then sets `turn.timedOut`; nothing matches the message text.
  - `finishBy` puts the finish time in the step prompt, and again when another account carries the step on: 120 minutes from then, or 15 minutes before wake-up if that is earlier, since `nightTick` stops every step at that point. The time is in the night's zone.
  - `finishStep` queues `WRAP_UP_TEXT` once in the same thread and session. `step.wrapUp` is saved before that, so a restart can't start a second one. The turn's own limit is 10 minutes, or `TURN_TIMEOUT` if shorter. It may run in the last 15 minutes before wake-up, but is stopped 2 minutes before it.
  - No last turn after Stop (the thread's or the night's), less than 12 minutes before wake-up, or when no account the step may use has room. Then, and when the last turn fails or hangs, the step ends as failed with the last text it wrote.
  - `lib.mjs` `leftFrom` reads `Left to do:` (up to 1,500 characters; the whole summary when the line is missing). The line stays in the summary. `Left to do: none` makes the step a normal finished one.
- **Ran out of time** is `status: 'failed'` plus `ranOut: true`, so whatever only counts finished steps stays right without a change. What reads it:
  - The app's row, the PDF's section and its first page show `status.js` `RAN_OUT` in the warning colour; in the PDF it is under **Didn't finish**. The counts ("3 of 5 steps done", the notification) leave it out.
  - Its `Settled:` lines count, since it wrote them itself. The tidy-up model isn't offered it as a finished step, and the old loose ends it was given aren't marked as checked.
  - **Merge now** treats it like any other step with commits: the tests and the merge check decide. Its **Keep** switch leaves it out.
  - **Try again** shows only when it committed nothing, as for a failed step; otherwise the finished part is saved and the rest carries on.
- **Carry on**: the left-over text is kept as `left` on the repeating or one-off task in `night.json`, and `leftNote` adds it to the next run's prompt as an agent's notes, not the owner's words. It goes when a run finishes or the owner rewrites the task. A run that failed or was never reached keeps the older one. A one-off task goes back to `queued`. Built-in steps get the last turn but carry nothing on.
- **Jobs left for an account**: `lib.mjs` `leftWhy` writes the night's reason when nothing that is left can run: `2 jobs need Claude personal, which is signed out.`, the budget sentence, or both. An account the night could use but that had no room is a budget stop; one it couldn't use at all is not.
  - `finishNight` saves `waitingWhy` (`waitReason`) beside `waitingFor` on such a step. It is missing for a budget stop and in reports from before January 2, 2027, which then show only the account.
  - `nextStep` asks for the usable accounts each time, so a job runs in the same night once its account is signed in. A night with nothing else to do doesn't wait for that.
- Reports older than 30 days are deleted. An unmerged branch stays in its repo.
- The one sentence per step is `status.js` `stepLine(step.summary)`, worked out each time it is shown (no stored field, no model call), so old reports have it too. It skips headings, labels, tables and code, and cuts near 160 characters. `stepPrompt` asks agents to put what is different for the owner in that first sentence.
- `stepPrompt` asks for an `Assumptions:` section after the required first sentence and before `For you:`. `lib.mjs` `parseAssumptions` keeps `step.summary` unchanged, saves up to three bullets in `step.assumptions`, and puts the display-only version in `step.summaryBody`; headings inside fenced code and malformed headings do not count. Old reports use `summary` as their body.
- `server.mjs` `writeReport` puts **In short** on the first page: open For you items, merge lines, then the steps in groups (didn't finish; the owner's tasks and repeating ones; other steps with commits in the hub repo; the rest). Each links to `#step-N`. For you items the night already sorted come after the page break. Titles there are cut at 60 characters and a repo is only its folder name; the full titles head the sections.
- Files: `~/.claude/hub/night/<date>/`, the PDF is `report.pdf`.
- The PDF and the bug hunt's screenshots need agent-browser's Chrome.
- The PDF is printed from a temporary copy, `report.print.html` (`shrink.mjs`): each picture becomes a JPEG at most 1400 px wide, one at a time. `report.html` and `shots/` keep the full-size files. If shrinking fails, takes over 60 seconds or has over 150 MB of pictures, the PDF prints at full size and the log says `pictures not shrunk`.

## Review and merge

- The **Keep** choice is remembered per night on that device.
- **Merge by itself**: the switch above the button is `hub.nightAuto` in that device's `localStorage`, one choice for every night. The button sends `auto: true` to `POST /api/night/review`; anything but a real `true` counts as off.
  - It changes only the first message. `lib.mjs` `reviewPrompt` swaps the "ask me before merging" sentence for the owner's approval (this branch, these repos) and adds `autoRules` at the end: what it may fix, when it must stop, how it asks. With the switch off the message is word for word what it was. The hub itself checks none of these rules; the agent does.
  - A stop is Claude's AskUserQuestion, so **Needs you** and the `Claude asks` notification come from [Questions](#questions). After an hour without an answer the turn goes on, and the rules say to leave that repo unmerged. The answer to **Skip** tells an agent to use its best judgment, so the rules say a skip is a no.
  - Codex has no question tool. There the reason and the question start the last message, so the thread shows as done and unread, and the notification starts with `Not merged`.
  - It pushes with `hub push`, which keeps the lock and `HUB_PUSH_ONLY`, because the usual push only runs when the turn ends and a question can hold the turn open.
  - Counted as `review-auto`; `review-merge` counts only reviews that ask.
- With switches off the button says `Review and merge (2 left out)`, or `Review, then merge (2 left out)`. The review thread takes those commits out with `git revert` before merging.
- Each step records its commit range, `base..head`, in `run.json`.
- Every repo it merges is pushed after each turn, not just the hub repo.
- Turned-down ideas are an Up next task switched off in the report, or one of the agent's ideas deleted from Up next. The newest 40 are in `~/.claude/hub/night.json` under `refused` (`lib.mjs` `refusedAdd`, `refusedNote`).
- **What to do on each computer**: `lib.mjs` `afterMerge` (words only) and `server.mjs` `computersFor` (the facts). `GET /api/night` sends the result as `computers`; the app, `reviewPrompt` and the PDF show that same text. `null`, so nothing is shown, when the night didn't touch the hub's repo.
  - Does the night change the setup? The setup files of the merged result (`mergeCheck` `tree`) against main's, so an included older night counts and work main already has doesn't. On a clash, `git diff main...branch`. It reads the saved commits, so it still answers once the branch is deleted, and for reports made before this existed.
  - Steps switched off with **Keep** still count; the review thread is told so. After the merge the machines' own state decides.
  - Merged means main has the checked commit (`landed`), so **Merge now**, a review thread and a merge inside a newer night all count.
  - After the merge a machine is done only when it answers, says `ok`, and its `setup.v` is that of the setup now on main. `ok` alone could be about the setup before. A Windows machine whose commit doesn't have the new files yet is told to wait for them, because `./bootstrap.sh` run too early applies the old ones.
  - A hub too old to send `setup` gets the command too: when it updates, its first start takes the setup as applied without running it.
  - If the night changed no setup file, only a machine still waiting for the command, or whose setup failed, from an earlier update is named.
  - Which machines run a hub is kept in `~/.claude/hub/hubs.json` (id, system, last answer; 60 days), since the merge restarts the hub and a machine that is off would be forgotten. Phones and other devices never get in.
  - No request loop of its own: the Night screen's 5-second poll and the shared device scan.

## Does it still merge?

- If main or the branch moves later, the merge is tried again when you open the Night screen, and the test result says `before the latest change`.
- `git merge-tree` works the result out beside the checkout. Nothing there is checked out, merged, committed or stashed.
- **Clashes only in the code map**: when every clashing path is inside the top-level `graphify-out/`, `mergeTreeOf` (`server.mjs`) takes the night branch's copy of each, a file it deleted included, and calls the merge clean. Map files that didn't clash merge as usual. The next normal refresh brings the map up to date; a merge never rebuilds it.
  - The settled result is written with an index of its own in a temporary folder. Its `tree` has no clash markers, so the tests, `computersFor` and `landed` all see the finished merge. `map` in `mergeCheck` is how many files were taken.
  - Every path git names in a `CONFLICT` message must be in there too, not only the clashing files: a folder whose new name is unclear clashes without naming a file. `graphify-out-notes.md` and `docs/graphify-out/x` are real clashes.
  - Git follows renames, so a clash inside the map can hold an edit to a file outside it. `mapClash` (`lib.mjs`) compares each side of the clash with what that side has at that path. If they differ, the merge is tried once more with only identical files counted as renamed (`FLAT`), and stays a clash unless that comes out clean.
  - The real merges go through `finishMerge`: the one that starts a night from an earlier unmerged night, and **Merge now**. When git stops only on map files, it puts `graphify-out/` as in the settled `tree`, checks that `git write-tree` gives exactly that `tree` (git refuses while anything is unmerged), and commits. Otherwise it throws and the caller takes the merge back. The test merge commits the `tree` directly.
  - `landed` still wants a merge that would change nothing, the map included. A settled clash always changes something, so it never makes a night count as merged.
  - A check saved as a clash in map files only, from before this existed, is worked out again.
  - The review thread's message says how to settle those files, because its agent merges by hand and git stops there.
- One line per repo above Review and merge: `Merges cleanly · 146 tests pass`, `Merges cleanly (8 code map files taken from the night)`, `Clashes with main in app.css, app.js`, `2 files were never committed: …`, `Merges cleanly · 1 test fails: <name>`, or `Not checked: <reason>`.
- Hub repo only, merge clean and at least 12 minutes left before wake-up: `npm ci` and `npm test` on the merged result in a throwaway worktree, `~/.claude/hub/night/<date>/merge-check`, 10 minutes at most, always removed.
- 1 to 3 failed tests (`tryAgain`): one more full `npm test` in the same worktree, without `npm ci`, only if there are still 12 minutes left before wake-up, with its own 10 minutes. More failures, a crash or a timeout: no second run.
  - The second run passes completely: the result counts as passed, `tests.again` holds the names that failed the first time, and the review thread is told so.
  - It doesn't: what failed in either run counts (`bothTries`). `tests.once` holds the ones that failed in only one run, which the review thread also gets.
  - It crashes or takes too long: the first run's failures stand, with the reason in `tests.second`.
  - While it works, `run.json` has `tests.first`, so a restart in the middle still names what failed. The run ends with the hub, and the next start removes the worktree.
- The report and its notification don't wait. The line says `running the tests…`, then `running the tests a second time…`, and the report and PDF are written again with the result.
- Saved in `run.json` as `mergeCheck` with both commit ids.
- The review thread starts from the same facts, is told the check covered the full branch when steps were left out, and still asks before merging unless **Merge by itself** was on.
- Only the machine's real hub runs the tests. They start private hub copies that end nights of their own, so a copy that tested too would never stop.
- `lib.mjs` `parseMergeTree`, `mapClash`, `parseTap`, `tryAgain`, `bothTries`, `mergeLine`; `server.mjs` `tryMerge`, `testMerge`. Tests swap the command, for both runs, with `HUB_MERGE_TEST`.

## Merge now

- While it works, new messages wait in their queue.
- The confirmation lists each repo with its commits, whether tests ran and whether it gets pushed.
- Shown only when all of these hold:
  - the night has ended, and no step is switched off with Keep on that device;
  - every repo with commits merges cleanly as things stand, and nothing in a night worktree was left uncommitted;
  - the hub repo's tests passed on exactly these two commits;
  - no step has a commit error or a weakened-tests flag, an included night's steps too.
- Otherwise the grey line reads like `Merge now is off: 1 test fails`.
- It won't start while a turn, push, install, setup, merge check or night is running. While it works the hub neither pulls nor restarts.
- Then, one repo at a time:
  1. The live checkout must be on its main branch with no half-finished merge or rebase.
  2. Changes already there are saved with the normal `hub push`. If main moved because of that, it goes on only when nothing but `graphify-out/` changed and the merge is still clean, clashes only in the code map included ([Does it still merge?](#does-it-still-merge)).
  3. `git merge --no-ff`. Clashes only in the code map get the night's copy and the merge is finished; if git stops on anything else, or the project's own commit check refuses, it is taken back with `git merge --abort`.
  4. The normal push. A refused push is reported, the merge stays.
  5. The worktree's `.night/*.md` under 1 MB are copied to `~/.claude/hub/night/<date>/notes/`.
  6. `git worktree remove` without `--force`, and `git branch -d`.
- A repo that failed keeps its worktree and branch.
- Each move is saved in `run.json` as `mergeRun`, so the result is there after the hub restarts onto the merged code.
- If a restart cuts it off, a merge that was made still gets its push and tidying, and one that wasn't is taken back and reported.
- Only the machine's real hub can do it: `POST /api/night/merge` with `{ key, drop }`.
- The PDF isn't written again after the merge.
- It shares `hub push`'s lock, `~/.claude/hub/sync.lock.d`, which names its owner's process, so a lock left by one that died is taken over at once.
- `status.js` `mergeReady`, `mergeResult`; `server.mjs` `runMerge`.

## Try it

- The night's server changes aren't in it, and it never installs itself over the live app.
- The link is gone once the branch is merged and its worktree cleaned up.
- Shown when anything under `hub/public` changed in the night's hub worktree.
- Served at `/preview/<night>/`: a new tab on desktop, the same tab on the phone. After the worktree is cleaned up it answers 404.

## For you

- Ticking a dated item also ticks it in **Coming up**, and the other way round.
- Each step ends its summary with a `For you:` list, up to 5 lines. The report (Night tab and PDF) gathers them, each naming the step or steps that raised it.
- **Do it** also fills in the project when the step named the repo.
- Ticks are kept by the machine that ran the night, in that night's `run.json` (`ticks`, by item id), through `POST /api/night/tick` with `{ key, id, done }`.
- A night from before this list existed still shows one line per step, with the ticks saved in that browser.
- A line with a real deadline ends with `(due YYYY-MM-DD)`, a date in the night's time zone. The hub takes the date off the line and keeps the item in **Coming up**. The PDF prints it after the action, as `(due Jan 9; <step>)`.

**Nice to do** (`[optional]` on a line, `optional: true` on the item)

- `stepPrompt` says when a line is optional: nothing breaks or is lost if the owner never does it. Only the tag counts, never the wording, so reports from before it look as they did.
- `taggedLine` reads the tag anywhere on the line. A line with a `(due …)` is never optional, even when tagged.
- A line that several steps raised is optional only if all of them tagged it (`joinItem`, by the rules or by the model).
- The app shows the open ones in a fold (`nice` in `forYou`, `app.js`), and its count drops with each tick or answer. The PDF has a count on the first page that links to the list after it, and it counts all of them. One that a later step settled goes under **Already sorted by the night** like any other.
- `looseAdd` skips them. If an earlier night put the same line on Loose ends, that row is left as it was and still shows there (`looseShown`); `looseTwin` finds it, so a tick on either counts for both.

**Open** (`[link: https://…]` on a line, `link` on the item, in For you, Coming up and Loose ends)

- `stepPrompt` asks for the tag on a line about one page, copied from the source. A line about several jobs gets none: one line per job instead.
- `taggedLine` takes it off first, because an address can hold brackets or what looks like another tag. `webLink` (`status.js`) decides: http or https, readable by `new URL`, no name or password, no spaces, up to 2,000 characters. Anything else is dropped and the line stays. Two different links on one line: neither.
- One rule for every join: a row shows a link only when its wordings agree. With two different ones it has none, and each stays on its own wording, so Open can't go to the wrong job.
  - For you (`linksOf`): such a line has `links` (`[{ action, link }]`) instead of `link`, for `looseAdd`.
  - Coming up: the wordings in `also` hold them. `upcomingAdd` turns two look-alikes with different links into a joined row, where it would otherwise keep only the longer text.
  - Loose ends: the wordings in `joined`. `looseAdd` does the same there.
  - Split gives each its own back (`upcomingSplit`, `looseSplit`).
- A line raised again fills in a missing link (`fillLink`), on the wording it was raised with. The same words with another link change nothing. On a line the owner typed or edited, only a missing link is filled in.
- The API sends `link` as part of the item. An older hub or app ignores it and shows the line as before.
- `linkButtons` (`app.js`) draws both buttons. It asks `webLink` again, since a line can come from another machine, and sets the address as an attribute, never as HTML.
- **I applied** needs `looksLikeJob`. It uses the row's own tick (in Sort them the Done answer), then `prepare` with `appliedText`, which leaves out a second "Apply to". Not on a line a night already sorted.
- What was opened is in localStorage `hub.opened` (`{ address: when }`) for a day, by address, so the same job offers it in every list and after an iPhone reloads the app.
- Counted as `line-applied`.

**Prepare answers** (instead of Do it on a line that asks to apply for a job)

- `mainAct` (`app.js`) picks the main button for For you, Loose ends, Sort them and Coming up: Prepare answers when `isJobLine` (`status.js`) says yes and no night sorted the line, else Do it. In doubt `isJobLine` says no. A coding test is never a job line, and a line with Yes and No doesn't ask `mainAct` for its buttons.
- `answersText` (`status.js`) makes the message from the line and its `link`. It asks `webLink` again, so a refused address is left out. The address has a line of its own. The hub never fetches the posting; the agent does, in the thread.
- The words "job application" in it are for Auto: a line with no project finds the one whose `.hub/words.txt` lists them (`matchProject`). Its other words must not name a project or look like LeetCode; the test in `test.mjs` checks both.
- It goes through `prepare` into the new-thread form, in the line's project, and is never sent.
- In Coming up the button sits under the text, as with Open, so the sentence keeps the full width on a phone.
- Every button in these lists is 44 px tall on a phone and in a window that narrow, and 36 px on a desktop (`.foryou .btn.sm` in `app.css`). The cards of Sort them have their own 52 px.
- The form's box grows with its text up to 40% of the screen (`field-sizing`; a browser without it scrolls), and a prepared message starts at its first line (`openComposer`).
- Counted as `prepare-answers`. Test: `screens.test.mjs`, 'Prepare answers instead of Do it'.

**Yes and No** (`POST /api/night/answer` with `{ key, id, answer }`: a report's line, or `{ id, answer }` for a Loose ends one; `answer` is `yes`, `no` or `null` to take it back)

- `status.js` `yesNo` decides which lines get the buttons: one that ends in `?` or starts with `Decide whether to`, `Decide if you want`, `Say if I should` or `Say whether I should`. A line with an `or`, a second `whether`, two questions, or one that asks for a fact (`which`, `did you`) doesn't. In doubt it says no, and the row keeps **Do it**. `stepPrompt` asks agents to write such lines as one plain question.
- An answer holds for every wording of the line in the reports and Loose ends (`lineOf`, found the way a tick finds them), never for another project (`sameLine`).
- A yes is only its task: `task.yes` in `night.json` is the line it answers (`yesses`). So a second tap finds the waiting task, and taking the task off Up next opens the line again, as a failed one does. It needs the night shift on here, and a project that is on this machine's list.
- While the task waits, the line stays in `looseNote`, so other steps don't raise it. When the step finishes, the hub counts the question as settled by it, unless that step raised it again.
- A no is kept in `night/declined.json` next to the Not now lines, with `no: true` and no `until`. Up to 100 of each are kept. The night prompt has its own paragraph for the newest 30 (`noNote`).
- Coming up is separate: a dated question answered with No keeps its reminders until it is ticked, as with Not now.

## One list, no repeats

- Settled lines are never dropped. They name the step that dealt with them.
- Later steps are told which undated lines earlier steps already raised (`tonightNote`, the newest 25), and end their summary with `Settled: <exact text>` when their work deals with one (`settledFrom`).
- While the night runs, lines with the same or similar wording are merged by rules (`forYouList`).
- When it ends, one small Haiku call on a Claude account with room also spots repeats in other words and lines a later step dealt with.
- It gets the lines and the start of each finished step's summary, and can only answer with numbers.
- It is held to the rules: never across two different repos or due dates, never two lines of one step, and only a finished step that ran after the line was raised can settle it.
- A merged item keeps its longest original wording.
- No account, a bad answer or 30 seconds without one: the list stays as the rules made it.
- Settled lines keep **Do it** in **Already sorted by the night**.
- Saved as `forYou` in `run.json`; each step keeps its own lines too.

## Coming up

- `splitComing` (`status.js`, no browser needed) takes the open lines and today's date (`localDay`) and gives `{ ahead, shown, past, jobs }`. `paintComing` (`app.js`) draws `shown`, **N more**, then the two closed rows. Only the screen changes: the saved list, the reminders and the notes for night agents know nothing about it.
  - `shown`: the first 3 lines still ahead, or every line due today or tomorrow when that is more. An overdue line in the list (one alone, or the hub's own sign-in line) shows without taking a place. `ahead` is the whole list with **N more** open, so N is `ahead` minus `shown`.
- **Lines past their date** (`.up-past`): from 2 up, latest first. One alone stays in the list, after today and tomorrow. A sign-in line (`command`) is never in the row and doesn't count towards the 2.
  - `pastOpen`, `sayPast` and the tap that can't fold a line being changed work as in the applications row below. Only the count is yellow.
  - **Take all N off** (`takeOff`) sends `DELETE /api/upcoming/<id>` for each line to its own machine. It uses the lines the button was drawn with, minus the ticked ones, so a line that arrived later is never taken. Lines that couldn't be saved stay, and the notice counts them. Undo sends `{ done: false }` for the ones that went. The button is hidden while any line is being changed, so a redraw can't wipe the form.
- `reveal` puts a line that was just added, changed, split or brought back by Undo in sight: it opens the row the line is in, or **N more** when it would be behind that.
- A redraw keeps the keyboard's place: what had the focus is found again by its label, or by its row for the row heads.
- An item goes away 7 days after its due date, or 7 days after it was ticked.
- **Job applications** (`isJobLine` in `status.js`, `paintComing` in `app.js`): lines that ask to apply for a job and are due more than 2 days from now, by calendar date (`localDay`), go in one closed row (`.up-jobs`), the last before the sorted ones.
  - 2 days matches the first reminder. Under 4 such lines, no row.
  - `isJobLine` says no when in doubt, so the line stays in sight. `apply to` needs a name with a capital or a job word after it; `apply for` and a bare `and apply` need a job word. No for a visa, loan, university and the like, for a line that starts with cancel, check, register, renew or sign, and for one with a coding test, an interview or a second form in it. The exception is a line that starts with `apply to` or `apply for` and mentions interviews only as a remark on how the company works (`INTERVIEW_REMARK`: `they interview as applications arrive`, `interviews are rolling`).
  - `jobsOpen` keeps it open through a repaint, until the Threads screen is left. While a line inside is being changed, a tap on the row doesn't close it.
  - A tick changes the count and `next:` at once (`sayJobs`); the ticked line leaves on the next load, like the others. Opening the row counts as `jobs-row` in [What you use](#what-you-use).
- The Threads tab asks once a minute and redraws only when the answer changed (`upShown`), so a tap or the keyboard's place in the list isn't lost. The reply is compressed, and an unchanged one is a 304 (`tagged`).
- Time left reads `in 11 days`, `tomorrow`, `today`, or `overdue 2 days`, in yellow when it is in the list itself.
- Kept by the machine that ran the night in `~/.claude/hub/upcoming.json`, served at `GET /api/upcoming`, ticked with `POST /api/upcoming/<id>`.
- The app asks every machine that's on through the per-machine route and shows them together. A tick counts on every device, and moving the night shift to another machine doesn't hide the old list.
- Night agents are told what is already open (up to 15) and asked not to list it again unless something changed.
- If a later night repeats an item's exact text with another date, the item moves to that date. A ticked item stays ticked.
- Similar wording on the same day also merges, also when only one of the two names a repo, but never across two different repos (`openNote`, `similarAction`).
- Reminders go out at 9:00 in the night's time zone. Each one sent is written down, so a restart never repeats it. Without internet they [go out late](#notifications-from-any-machine).
- `lib.mjs` `upcomingAdd`, `upcomingLive`, `upcomingReminders`.
- **Practise first** shows on a row whose text passes `isCodingTest` (`status.js`): coding test, coding assessment, online assessment, HackerRank, CodeSignal, Codility or CoderPad. Then both buttons sit under the text (`.acts-row.yn`, as in For you), so the sentence keeps the full width on a phone.
- It fills the new-thread box with `practiseText` and opens the form with no project, also when the row has one, so Auto routes it by `looksLikeLeetCode` to `~/leetcode`. Nothing is sent.
- The hub's own Claude sign-in lines are added when the list is read: see [When a sign-in ends](#when-a-sign-in-ends).
- **Open** means `upcomingOpen` (`lib.mjs`): not ticked and not sorted by a night. The reminders, the list and its **N more**, `openNote`, `mark_done`, joining repeats and the check below all go by it; `app.js` tests the same two fields.

**Checking dated ones** (`upcomingToCheck`, `upcomingCheckNote`, `upcomingSettle`)

- The `audit` step's prompt gets up to 15 open lines with their dates, the soonest first. Left out: ticked, removed and sorted ones, ones the owner brought back, and the hub's own sign-in lines. Their ids are kept on the step (`dueChecks`), apart from the Loose ends ones (`checks`), because the same words can be on both lists.
- The rules are the ones for [Loose ends](#loose-ends) (`CHECK_RULES`), plus: a job counts only when the project's own tracker shows that exact job as applied, rejected or closed. Several jobs in one line, or a company with several openings, stay open unless every one is clear.
- The step ends with `Settled: <exact text> [why: <evidence>]`. `settledFrom` takes the reason out first, up to 200 characters. It is shown as plain text.
- `finishStep` passes those lines to `upcomingSettle` before Loose ends. Only the lines the step was given count, and only by their exact text or a joined wording. Similar words, another date or two possible lines change nothing. A matched line gets its date and `exact`, so it can't settle something that only sounds alike on Loose ends or in tonight's report.
- As with Loose ends, a step that ran out of time but wrote its ending counts. A failed one doesn't.
- Saved on the item: `settledBy` (the step's title), `settledAt`, `settledWhy`. `done` stays `false`, so an older hub shows the line as open.
- **Undo** is the same `POST /api/upcoming/<id>` with `{ done: false }` (`upcomingTick`). It clears those three and sets `noSettle`, which keeps every later night off that line. The mark survives a join, a split and a moved date. Typing the same line again with **Add a deadline** does the same as Undo.
- Each night's report follows: `sortReports` writes `sorted` in `run.json` (`{ <line>: step title or false }`), and `forYouOf` reads it, so the app and the PDF put the line under **Already sorted by the night**, and Undo takes it out again.
- A line raised again is treated like a ticked one: it stays sorted, and takes the new date. `doneNote` lists sorted lines (the newest 30) so nights don't raise them. From a thread, a later date makes a new open line. An open line and a sorted one that sound alike are never folded into one when the list is read, which would hide the open one.

**Links for lines that have none** (`linkCheckNote`, `linksFrom`, `giveLinks`)

- The same `audit` step is asked for `Link: <exact text> [link: …]`, for the lines it was given from both lists. Only when the project's own list or tracker has exactly one row that is that job and still open. The hub looks nothing up itself.
- `finishStep` reads those lines for this step only, so another step's "Link: …" sentence stays in its summary.
- `giveLinks` matches them as `upcomingSettle` does: only lines the step was given, by exact text or a joined wording. It gives nothing when there is a link already (also inside a joined row), when two lines could be meant, or when two answers disagree.
- The lists in the prompt show the links that are there, so the step skips those.

## Loose ends

- Each row shows its age and how many nights raised it.
- Stored in `~/.claude/hub/loose.json`. Night agents are told not to raise open ones again.
- A line tagged `[tonight only]` or `[optional]` stays in its own report.
- `lib.mjs` `looseAdd`, `looseFill`, `looseNote`.

**Sort them** (`startSort`, `sendAnswer`, `sortCard` in `forYou`, `app.js`)

- Order: `sortOrder` in `status.js`. Lines never kept come first, then by the last night that raised them, then the first. Kept ones follow, longest ago first. The order is fixed at the start; a line that another device answers, or a join takes away, drops out of the count.
- `sorting` on the Night screen holds the queue, the answers and the refusals, so a repaint draws the same card. Only the ids are kept, and what is open is worked out again each time.
- An answer shows at once and is sent through the same line of requests as Yes and No (`answered`, `answering`), so a quick Undo can't overtake it. Done and Keep use `night/loose`, Not now `night/decline`, Yes and No `night/answer`. Undo sends the opposite.
- A refused answer puts its card first again with the hub's words. A refused Undo leaves the answer and shows a toast. So does any refusal after Stop.
- Keep is `POST /api/night/loose` with `{ id, keep }`. `looseKeep` sets `keptAt` and `at` (which the 30 days count from), and keeps the values from before in `keptWas`, so `keep: false` takes back the last one. A line that comes back two weeks after a tick loses `keptAt`.
- Resuming: localStorage `hub.sort.<machine>` is when this device began, in the hub's time. Lines kept since then are left out until he reaches the end; the other answers leave the open list by themselves. Another device starts from the shared order.
- The card's entrance is `.enter` with a negative delay, so a repaint in the middle doesn't start it again. A held Enter key answers one card only.
- Counted as `sort-them`, once per start.

**Joining repeats** (`tidyLoose`, after the night's own lines are in)

- Goes the way of [Repeats in other words](#repeats-in-other-words): `repeatItems`, `repeatGroups` and `upcomingJoin` serve both lists. Only the question (`looseRepeatPrompt`, stricter because no shared date narrows it down) and how the joined row is built (`looseJoin`) are its own. One Haiku call, up to 60 seconds, since it reads the whole open list (12 to 35 seconds when tried).
- Rules the hub enforces: only open lines, never ticked, settled, Not now or split ones, never two different repos, and every two must share a word. A line that offers a choice ("do A, or B") never takes in one that doesn't: Haiku got that one wrong in 2 of 17 tries on the real list, even with the wording as it is now.
- The row keeps the text and id of the line that covers every job. `also` has all other wordings, `joined` the originals (for the row's `3 joined` and Split), `first` the earliest and `last` the latest night. `nights` counts the saved nights that raised any of the wordings, each once.
- Ticks from old reports, old ids and later nights find the row by any wording. `LOOSE_WORDINGS` (10) never drops one that a join brought in, and a longer wording never replaces a joined row's text.
- Before the very first join the list is copied to `loose.before-join.json`.
- `POST /api/night/loose/split` with `{ id }` brings the originals back (`looseSplit`, on `upcomingSplit`).

**Checking old ones** (`looseToCheck`, `looseCheckNote`)

- The `audit` step's prompt gets up to 15 open lines: those about merging, pushing or committing first (`GIT_JOB`, since git can prove them), then never checked first, then the longest ago. The git ones are looked at every night, so 15 of them open would leave no room for the rest. Their ids are kept on the step (`checks`).
- The agent only reads, and settles a line with the usual `Settled: <exact text>` when it saw the evidence. Each line and its evidence goes in `.night/audit.md`.
- `checkedAt` is saved on the lines only when the step finished, so a failed one looks at the same lines again.

## Repeats in other words

- Items brought back with **Split** are never joined again.
- When a night ends, one small Haiku call on a Claude account with room looks at the open Coming up items that share a due date, and says which ask for the very same task. Skipped when none share one.
- It can only answer with numbers, and the hub holds it to the rules: same due date, never two different repos, never one the owner typed or edited, never a ticked or removed one, and they must share a word.
- The item that asks for every job the others ask for stays, with its id. Every original is kept inside it (`also`).
- `POST /api/upcoming/<id>/split` brings them back.
- Until then the joined item answers to all the old ids and wordings: a tick on last night's report still lands, a night repeating one adds nothing, and a reminder already sent isn't sent again.
- A new date on the item's own text moves it. A new date on one of the other wordings can only make it earlier, since that may be just one of its jobs.
- No account, a bad answer or no answer in 27 seconds: nothing changes.
- The first time the machine's real hub starts with this, it does the same once for what is already saved, after copying the list to `upcoming.before-join.json`.
- `lib.mjs` `repeatPrompt`, `repeatGroups`, `upcomingJoin`, `upcomingSplit`; `server.mjs` `tidyUpcoming`, `askRepeats`, `joinSaved`.

## Deadlines from a thread or from you

- A new date starts the item's reminders over. Reminders don't need the night shift.
- Daytime Claude and Codex threads have an `add_deadline` tool (`mcp.mjs`). Night steps don't get it and are refused.
- `POST /api/deadline` takes a real date, today or later, one line of up to 200 characters, at most 5 per turn, and only with the same per-start token as `attach_file`.
- The thread line reads `Added to Coming up: <text>, due Dec 29`. **Undo** takes off only what that line added (`DELETE /api/threads/<id>/deadlines/<line id>`). If the deadline was already there, the line says so and has no Undo.
- The item links back to its thread.
- **Add a deadline** saves on the machine serving the app (`POST /api/upcoming`). Editing is `PATCH /api/upcoming/<id>`. Removing is `DELETE`, and its Undo is `POST` with `{ done: false }`.
- A later night or thread repeating an item with the old date in slightly other words doesn't move it or add a second one (`ownDue`, `movedFrom`). A removed item isn't raised again by a night.
- What the owner types is only merged with an item of the same words, never with a look-alike.
- A machine that never had the night shift on uses its own time zone for reminders.
- `GET /api/upcoming?v=2` answers `{ list, edit: true }`. An older hub sends the bare list, and the app then shows its items without the edit buttons.
- `lib.mjs` `checkDeadline`, `upcomingPut`, `upcomingEdit`.

**Ticking from a thread** (`mark_done` in `mcp.mjs`, `POST /api/mark-done`, `markDone` in `server.mjs`)

- Daytime Claude and Codex threads only, with the same per-start token as `add_deadline`. Night steps don't get the tool and are refused.
- Without an `id` it changes nothing. It returns up to 5 open lines (`found`: `id`, `list`, `text`, `due`, and `alsoWorded` for a joined one) that share a naming word with what the owner said (`doneMatches`). Naming words are the ones `similarAction` compares, minus common ones (`COMMON`), plus names of 2 or 3 letters written with a capital inside a sentence. The rarer the shared word, the higher the line.
- Open means not ticked, not sorted by a night (on either list) and not answered with No. A Not now line counts, or it would come back after its two weeks.
- An `id` is `coming:<id>` or `loose:<id>`, because the same words can be on both lists. The agent may only tick when the owner's words cover everything in the line. The hub can't check that, so the tool description and the reply both say it.
- With an `id` it runs `tickListed`, the same function a tap runs on either list, so the line in each night's report follows. At most 5 ticks a turn.
- The thread item is `{ kind: 'ticked', item, list, action, doneAt, added }`. A line that was already ticked says so and has no Undo.
- **Undo** is `DELETE /api/threads/<id>/ticks/<line id>`. It takes back only the tick with that `doneAt`: report lines ticked at another time stay ticked, and an item ticked again since is refused.
- The hub's own Claude sign-in lines, and saved lines it hides because of them, can't be ticked.
- Limit: only the lists on the thread's own machine. When they are kept on another one, it finds nothing and says so.
- The tool carries `_meta` `anthropic/alwaysLoad`. Claude Code otherwise shows only a tool's name until the agent searches for it, and the owner never asks for this one by name.

## Set it up

- A tagged machine belongs to the tailnet rather than to the owner: its key no longer expires, and rules written for the owner's user no longer cover it.
- A tagged machine reports `tagged-devices` instead of the owner's login. That is why the hub saves the owner in `~/.claude/hub/owner.json` before tagging.
- The second grant in the policy file is needed because a rule written for the owner's devices doesn't cover tagged ones.
- `hub app` serves the machine's own address and also `svc:hub`. `hub app stop` drains the machine out of the Service first.

## Who gets in

- Tailscale stamps the login on each request and strips forged ones.
- Without `owner.json` checks, two tagged machines would trust each other's `tagged-devices`.

## Threads tab

- **By project** groups clones of one repo on different machines as one group. Each row names its machine.
- Message search shows an **In messages** section with a line around each match.
- The **Night** chip is remembered per device and shows how many night threads are working. It covers these lists, the desktop sidebar and search.
- A night thread that needs you, or that you have open, always shows. A search ends with how many it left out.
- The machine chip choice is remembered too.
- **Pinned** is on the Threads tab only, not in the desktop sidebar or a machine's own page. A search hides it and shows its results alone.
  - Only thread ids are kept, per device, as `hub.pins` (first pinned first, 8 at most). Nothing goes to a hub, and pins aren't shared between devices.
  - The rows are drawn from the thread list already loaded, so a pin follows the machine chip and the Night chip like any other row (a night thread that needs you still shows).
  - An id with no thread in the list isn't drawn: archived, deleted, or on a machine that is off. It isn't deleted from `hub.pins`, because the list can't tell those apart and a laptop that wakes up should have its pins back.
  - A ninth pin takes the place of the oldest such missing id. With all 8 there it is refused with a notice.
  - `status.js` `pinIds`, `pinToggle`; `app.js` `togglePin`, `pinButton`. Tests: `status.test.mjs` (the list itself), `screens.test.mjs` (reload, archive, Night and machine chips).
- A project folder opens by itself while a thread in it works, needs you or is the open one (sidebar), and closes when that ends. `app.js` `folder`.
  - Only a tap, Enter or Space on the folder's line is remembered, per device, as `hub.fold.<repo>`: `1` open, `0` closed. That choice then wins over opening and closing by itself.
  - It is saved from the `click`, not the `toggle` event, which also fires when the app opens the folder. The click comes before the change, so the opposite of `d.open` is stored.
  - It never closes around a rename box or the row the keyboard is on; the next redraw after that closes it.
  - Until 2026-12-24 an automatic opening was saved as `1` too. Those values were kept, so such a folder stays open until it is tapped closed.
- **What one status change costs** with History open on desktop (sidebar and Threads tab both full). The page asks every row for its relative time again; setting up a date formatter for each label older than a day was about 90% of the page's script time, so `clock.js` `dayText` keeps two and makes new ones when the device's time zone offset changes. Test: `rows.test.mjs` counts the formatters one change sets up.
  - Measured 2027-01-02 on dell-wsl, 1280x800, made-up threads marked read one at a time. Script and server work are averages per change; blocked means tasks over 50 ms:

    | | Page script before | after | Blocked before | after | Server (`publishStatus`), not changed |
    |---|---|---|---|---|---|
    | 220 threads | 25 ms | 3.5 ms | none | none | 1.5 ms |
    | 220 threads, CPU 4x slower, 20 changes | 137 ms | 17 ms | 21 tasks, 3.1 s in all | none | |
    | 3,200 threads, 8 changes | 428 ms | 46 ms | 11 tasks, 4.6 s in all | 6 tasks, 0.4 s in all | 9 to 11 ms |
  - **By project** draws only the last 24 hours, which need no date: 4 to 5 ms with 3,200 threads, before and after.
  - Left alone: the hub still draws up and compares every summary per change, and `mergeStatus` takes under 1 ms with 3,200. What is left in the page is mostly `keptList` comparing each row's contents (32 of the 46 ms).

## Thread names

- Enter saves a rename, Escape cancels.
- While a rename is being saved, every list draws the new name (`app.js` `renamed`, `nameOf`), because one fetched or streamed meanwhile still has the old one. After the save, `statusRevision` moves, so an answer asked for before it is dropped.
- Auto-naming spends a sliver of the account's 5-hour window.
- A rename doesn't count as activity, and it survives editing the first message.
- Auto-name asks Haiku on the same account (no tools, no hooks, 20-second limit) for a 2 to 5 word name and swaps it in on every open screen.
- Skipped for night threads, Codex turns, threads already renamed (also mid-call), and first messages under 6 words. An odd or failed answer keeps the old title.
- `server.mjs` `autoName`, `lib.mjs` `cleanTitle`.

## Projects tab

- Below the list: a new project from a folder, and a rescan, for the chosen machine or all of them.
- The row shows which machines have the project.
- Clones of the same remote are one project however the remote is written (`git@github.com:a/b.git`, `https://github.com/A/b`, …).
- Projects with no remote stay per machine.
- With a machine chip picked, **Start on** isn't asked, and the rescan covers that machine only.
- Rows are kept between refreshes, as on Threads (`allProjects`, `keptList`), so keyboard focus and a tap survive. A project's row, its line of buttons and its **Start on** choice are kept apart: a star, or a push starting, changes the buttons and leaves the row. Each has a signature holding everything it draws and its taps use; add to it when one shows something new, or the screen keeps showing the old value. Test: `screens.test.mjs`, 'Projects and Learning keep the rows'.
- In the new-thread form, projects elsewhere are under *On other machines*. Picking one moves the draft to that machine.
- `?new` always opens the form under Threads (`devTab`), whichever of the machine's tabs was open last.
- Text the app types into the form for you (Do it, Prepare answers, Practise first, Fix with an agent, Ask the agent, Pick up) goes through `prepare`: a message you typed there and never sent comes back with **Undo**. Its own earlier text, untouched, is replaced without a word.

## Project status line

- The first non-empty line of `.hub/status.txt`, cut to 120 characters, plain text, only the first 4 KB read, with "updated …" from the file's modified time.
- Agents rewrite it when they change what it counts, for example from a script that runs after a tracker edit.
- The newest copy wins when several machines have the project.
- `GET /api/projects` adds `status: { text, at }`; `lib.mjs` `statusLine`.

## Project topic words

- `.hub/words.txt`: `#` lines skipped, first 4 KB. For example `resume, cv, cover letter, interview`.
- Matched as whole words in any case, except one written in capitals only (`AT`, `CV`), which matches only in capitals so `AT` never catches "look at".
- Read again only when the file changes (`lib.mjs` `topicWords`).

## Project links

- `.hub/links.txt`: address, a tab, a label. `#` lines, lines without a tab, a label or a web address are skipped. A label is cut to 60 characters. At most 1 MB (`hubFile` with its `max`; a line the limit cuts through is dropped) and 5,000 lines.
- Kept parsed in `linksOf` (`server.mjs`) and read again only when the modified time changes.
- Matching is `linkList` and `linkLabel` in `lib.mjs`. An address has up to two keys, and one in common is a match:
  - host + path + the parameters that aren't tracking. Those stay in because `careers?gh_jid=1` and `careers?gh_jid=2` are two jobs on one page. No path: no key, so a company's home page never matches.
  - host + job number: a UUID or 5+ digits, from `gh_jid`, `jobId` or `job_id`, else from the end of the last path part. The parameter wins, because the path's number can belong to a page several jobs share.
- Labels that disagree give `null`, and the app says nothing.
- `POST /api/d/<machine>/links` with `{ project, urls }`, up to 100 links → `{ labels: { link: label or null } }`. A link that isn't on the list is left out, and `labels` is `null` without a file. It only reads. It is a POST because 100 addresses don't fit in a URL.
- It is not `/projects/links`: an older hub sets up a new project for any POST under `/projects`. There, `/links` is a plain 404 and the app shows nothing.
- In `app.js`: `lookUp` (waits 180 ms, so a burst is one call), `askList` (one at a time), `linkLabels` (the call itself, 100 links each, shared with the file viewer's `labelJobs`), `tagLinks`. Only links `looksLikeJob` accepts are asked about. Everything on screen is asked again when the thread loads and when a turn ends; a pasted link is asked each time it changes.
- A tag that arrives late can make lines above the reader taller, and iPhone Safari doesn't correct for that by itself, so `askList` puts the first visible line back where it was.
- The tag is a `.linktag` next to the link. `ownText` leaves it out where a row or a job gets its name (Pick rows, "did you apply?").

## Is it on GitHub?

- `behind by 4` alone stays grey: nothing is at risk.
- `git status` against the last fetch (`GET /api/sync`, cached a minute), so it never fetches.
- `gitSync` (`lib.mjs`) splits the files: `changed` is the owner's own, `generated` is what sits in a `graphify-out/` at any depth. A file moved in or out of it is the owner's. `syncLine` and **Push now** use only `changed` and `ahead`. An older hub sends no `generated`: that reads as 0, and its `changed` still includes the map. `hub push` commits both, and `repoCheck` (`hub doctor`) counts both, because any file can block the update pull.
- `noRemote: true` (`syncOf`, from `git remote`, not the index) means no remote at all. `syncLine` then ignores ahead and behind, because such a branch can only track another local one. With a remote but no upstream (a branch never pushed, or no branch checked out) it says `branch <name> not pushed` when `hub push` may put that branch on GitHub (`first`, from `neverPushed`), else `local only`, unless every commit is already on a remote branch (`saved`, from `git rev-list HEAD --not --remotes`).
- **Push now** runs `hub push` on that repo, only for repos on the `hub push` allow-list. With no upstream it shows only when there is a `first`. The failure reason is from `~/.claude/hub/failed`.

## Are its GitHub runs failing?

- Tapping the line opens the newest failed run.
- The row reads `GitHub runs failing ×3 since Nov 30`. It covers recent runs on the default branch.
- Each hub runs `gh run list` in its GitHub repos in the background, one at a time, cached 15 minutes, only if `gh` is logged in (checked hourly). Clones on several machines show one line.

## Same code

- A hub restarts onto new code as soon as no turn is running, and an open app reloads within 20 seconds.
- Settings names the machine serving the app.
- A push tells every other hub to pull at once. Each also checks every 5 minutes.
- The machine card reads `code abc1234 · 3h ago`, and `behind` compares with online peers.

## Same setup

- Messages sent meanwhile wait in their queue. **Setup update failed** shows the last 30 lines and **Fix with an agent**.
- Setup files, compared at HEAD: `bootstrap.sh`, `claude/`, `codex/`, `agents-skills/`, `mcp.md`.
- It waits until no turn, push, `npm ci` or night shift is running. There is no terminal, so its sudo step skips itself. 15-minute limit.
- Full output: `~/.claude/hub/bootstrap.log`. `~/.claude/hub/setup.json` remembers which setup was last tried and how it went, so a failed run isn't retried until the setup changes again.
- `/api/info` sends it as `setup`: `state`, `at`, and `v`, a short hash of the setup files last tried, which the night's report compares with main's (see Review and merge).
- The card says `Setup applied 2h ago`, `Applying the new setup…` or **Setup update failed**.
- Running `./bootstrap.sh` by hand clears that line: it deletes `setup.json`, which the hub then reads as "applied now". Not when a step below failed.
- Steps that matter: GSD, the Codex settings, the hub's `npm ci`. One that fails doesn't stop the rest; the last line is then `FAILED: GSD` and the exit code 1, which gives **Setup update failed**. The rest (ffmpeg, Tailscale without sudo, logins) only prints a line.
- `put_rules` in `bootstrap.sh` installs `claude/CLAUDE.md` and `codex/AGENTS.md`: the repo's file, then the lines that are only on this machine, under `# Added on this machine` unless they start with a heading of their own. `<file>.setup` beside each is what the last run installed, so a line the repo drops goes instead of being taken for the owner's. `capture.sh` copies the live files back whole, so run it after `bootstrap.sh`, not before: from an older setup it would take newer rules out of the repo (`git diff` shows it).
- `codex/config-merge.mjs` puts the tables of `codex/config.portable.toml` into `~/.codex/config.toml`, going by their headers. The marker comment it used to look for is dropped when GSD rewrites the file, so every later run added the tables again, and Codex and GSD refuse a doubled file.
- `repair` runs before GSD: a repeated portable table goes when its settings are identical, and `config.toml.pre-repair` keeps the file as it was before the first repair. A top-level line that is exactly `model = "gpt-5.6-luna"`, the default this setup wrote until December 2026, becomes `gpt-6.2-sol`; any other model line stays. Copies that differ stay, with a WARN naming the table, and the setup counts as failed. `append` runs after GSD and adds only the tables that are missing.

## Same repos

- `git pull --ff-only` in the turn's repo, for Claude and Codex turns. `hub push` after the turn reconciles.

## Notifications from any machine

- Hubs that were off catch up within 10 minutes of coming back.
- The phone's subscription is shared with every other hub, with the keys it was made with.
- Those keys only travel hub to hub. A browser asking for them is refused.
- Only the plain `<project> · done` is ever skipped, and the hub decides that before sending. Never filter in `sw.js`: iOS expects every push to show something and can withdraw the permission.
- The app's `seen` request carries `here`: page visible, `document.hasFocus()`, and input in the last 60 s (`ownerHere` in `app.js`, one passive listener, no timers). The installed iPhone/iPad app doesn't ask `hasFocus()`.
- The `scroll` event doesn't count as input, because a streaming reply scrolls the page by itself. Wheel, touch and keys do. A mouse event without movement doesn't count either.
- `server.mjs` keeps the time of the last `here: true` per thread in `hereAt`: in memory only, not in the thread file or the `What you use` counts, and gone after a restart. It is a WeakMap on the thread itself, so an archived thread's time goes with it, but only after its last turn has decided on the push.
- `ownerSaw`: a `here: true` that arrived after the turn ended skips the push. When the git push is done sooner, it waits for that request until 3 s after the turn's end. No request, an old app (no body) or a slow line: it notifies.
- `agent.log` gets `no push, the owner was looking at the thread: <project> · done` for each skip, next to the `notify` lines of those sent.

**Late ones, after no internet** (`server.mjs` `remind`, `lateTick`, `wordsNow`; `lib.mjs` `pushFailure`, `pushWaits`, `dueNow`, `signInNow`, `reportUntil`, `lateNote`)

- Why: on December 31, 2026 and January 1, 2027 twelve notifications were lost, because each is recorded as sent before it goes out. That order stays: a restart must never repeat one.
- `sendPush` answers per phone: `sent`, `refused` (there is a status code), `unreached` (`EAI_AGAIN`, `ENOTFOUND`, `ENETUNREACH`, `EHOSTUNREACH`, `ECONNREFUSED`, and not while reading or writing) or `unsure` (a timeout, a reset, anything else). Only when every phone is `unreached` does a message wait. One phone that got it, or might have, ends it.
- Only the three kinds that go through `remind` can wait: deadline, sign-in, morning report. The rest is stale within minutes. Only the real hub (`MAIN_HUB`) does any of it.
- `~/.claude/hub/late.json`: `[{ kind: 'due' | 'signin' | 'report', id, slot, until, title, at }]`. No text: `wordsNow` makes it again from the lists as they are then. `slot` is the one in `remindedAt` or `signin-reminders.json`; `at` is the last try, so the 5 minutes also hold after a restart.
- One entry per line, account or night. A newer reminder about the same thing replaces the one that waits.
- `lateTick` runs every minute, one at a time. It writes the file without the messages, sends, and puts them back only when they are all `unreached` again. A crash in between loses them.
- Nothing about a deadline or a sign-in goes out before 9:00 in the night's zone; it stays in the file.
- The sign-in reminder of 3 days before is dropped on the last day, which has its own. An account that is signed out, or whose end has passed, reads `sign-in has ended`.
- A report waits until the next night starts, or for a day when the night shift is off. It is dropped sooner after a tick, an answer, **Merge now** or **Review and merge** on it, or when it is opened by its own address (`?key=`). The Night tab alone doesn't count: it asks every 5 seconds, also in a window nobody is looking at.
- Time to live at the push service: until the message stops being true (midnight, the next night), at most 24 hours. An hour for all the others. These three also give up on a connection after a minute of silence.
- An older hub that needs the relay hears a waiting message only when it finally goes out.
- `agent.log`: `no connection, waiting to send: <title>`, `sent late: <titles>`, `no longer worth sending: <title> (<why>)`, `late, but refused or unsure, so not tried again: <titles>`. Never the text. A try that still finds no connection logs nothing.
- The tests put a push service of their own and a clock in the hub's process (`no internet at 9:00: …`).

## Which account runs

- `pickProvider`: personal → school → Codex. Claude's stream reports each account's 5-hour usage (`rate_limit_event`).
- Codex is used only when every Claude account is out.
- Night steps: `nightPick` hands `pickProvider` the idle accounts sorted by weekly use, least first; no reading counts as 0 and a tie keeps the order above. Daytime threads keep the fixed order. See [Usage](#usage).
- Switching between Claude accounts copies the session transcript (`<config>/projects/<slug>/<id>.jsonl`) to the other profile and resumes the same session id.
- The hub sets `CLAUDE_CODE_DISABLE_ACCOUNT_DIALOG=1` on its Claude runs. Claude Code 2.1.341 and later otherwise refuses to resume another account's session.
- Switching to or from Codex hands over a transcript of the turns the new agent missed, plus any partial work.

## Any number of accounts

- Choosing a Codex account in the app swaps the model list for Codex's own models.
- Every `~/.claude-<name>` profile is a Claude account. `~/.codex` and any `~/.codex-<name>` are Codex accounts.
- Colours come per family, so existing accounts keep theirs.

## When a sign-in ends

- Signing in again clears the warnings and reminders.
- From `loginExpiresAt` in `claude auth status`. The hub keeps only that and `loggedIn`. An older Claude Code without the date shows nothing.
- The Accounts screen reads "Sign-in ends Dec 30". The desktop sidebar shows the earliest date across machines, with the machine's name.
- `hub doctor` warns too. **Ready for tonight?** warns when a sign-in ends before the wake-up time or within 3 days.
- Notifications go out at 9:00 in the night's time zone, or the morning before if it ends earlier than 9:00. Each is noted in `~/.claude/hub/signin-reminders.json`, so none repeats.
- `lib.mjs` `signInEnds`, `signInReminders`.

**The line in Coming up** (`signInLines`)

- `GET /api/upcoming` adds it on each read: `{ id: 'signin-<account>', action, due, account, command }`, plus `signedOut`. It is never saved, so it can't go stale. The read waits for the first look at the accounts after a start.
- No tick, because the line leaves by itself. An app from before this still draws one, and ticking it answers 409 with the reason. An older hub sends no `command`, so nothing changes there.
- Signed out means Claude answered `loggedIn: false` for an account this hub has seen signed in (`~/.claude/hub/signed-in.json`). Claude exits 1 then, but still prints its answer.
- A check without an answer (a crash, a timeout) keeps what the last one said, `loggedIn` included, so one bad check no longer shows the account as logged out for 10 minutes.
- With nothing to keep (the first check after a start, or a new account), the hub asks again after 15 seconds, at most 5 times in a row, then goes back to every 10 minutes. Until an answer comes the account still counts as not signed in. `server.mjs` `checkProviders`, `unanswered`; tests shorten the wait with `HUB_SIGNIN_RETRY_MS`.

**Sign in from the app** (`server.mjs` `signingIn`, `app.js` `signInBox`; [SECURITY.md](../SECURITY.md) rule 14)

- Checked with Claude Code 2.1.358 without a terminal: `claude auth login` prints `If the browser didn't open, visit:`, the link, and `Paste code here if prompted >`, then reads the code from stdin. Half a code gets `That doesn't look like the full code.` on stderr, and it keeps waiting. A successful sign-in and a refused code were only tried against a stand-in.
- `POST accounts/<id>/signin` starts it and answers `{ url }`; `GET` gives the open attempt's link or null; `DELETE` cancels; `POST accounts/<id>/signin-code` sends `{ code }` and answers `{ email, accounts }`. 410 means this link is used up, so the app offers Start again; 400 means the same link still works.
- `BROWSER` is a program that ignores the link (`true`, `where.exe` on Windows), so no page opens on the PC.
- No link within 20 seconds: it gives up and the app shows the command. 45 seconds without a word after a code: 504, and the attempt stays open.
- When the command ends, `checkProviders` runs with `look`, which gets that account's `loggedIn` and email for the one reply. Signed in means `loggedIn`, and exit code 0 too when the account was still signed in before: a refused renewal leaves the old sign-in working.
- Checks can overlap (this one, the 10-minute one, the file watcher), so a check that started before one already shown is dropped (`checkShown`). Otherwise a slow one could bring "signed out" back.
- The hub doesn't restart onto new code while an attempt is open.
- Through another machine the routes count as slow (`slowRoute`), because the link can take longer than the 10 seconds a proxied request normally gets.
- `/api/info` has `login` (the command) on an account that is signed out or ends within 7 days, and the line has `account`. The app draws the button only with those, so an older hub shows just the command.
- The box is one DOM node per account while its screen is open, so a repaint keeps what was pasted; polls don't repaint while its field has the focus, and the app doesn't reload itself while there is a code in it. Leaving the screen forgets the code; coming back asks the hub.
- Tests shorten the waits with `HUB_LOGIN_LINK_MS` and `HUB_LOGIN_LIFE_MS`.

**Agents' lines about the same thing** (`signInOf`, `signInHidden`)

- Hidden in Coming up, For you, Loose ends, the printed report and the deadline reminders. Always when reading: `upcoming.json` and `loose.json` keep them.
- A line counts only when it names one account of this machine and every other word is on a short list (`SIGNIN_WORDS`), after taking out the command, this machine's name and the dates. Any other word (TAXMAN, another account, a second job) keeps it. A new harmless wording may stay visible too: add its word to the list.
- This machine's name counts only when Tailscale gave it: a WSL has the same hostname as the Windows beside it. "This machine" and "this PC" always count.
- Never hidden: what the owner typed or edited, and an account whose date the hub doesn't know.
- Night agents get the current dates in their prompt (`signInNote`), so they shouldn't list one at all.

## Routing

- `lib.mjs` `matchProject` matches the first message against the project index: "game" finds `Github/me/3d-game`, "game to vercel" the `-vercel` sub-repo.
- A name in the message scores 10, a topic word 1.
- The thread's first line then reads `Working in <project>, from the word “resume”`.
- With no match the turn runs in this repo, where CLAUDE.md's hub mode takes over.

## LeetCode practice

- The hub makes the folder the first time it is needed.
- What counts: the word LeetCode or NeetCode, a `class Solution`, or a header like "121. Best Time to Buy and Sell Stock" (`status.js` `looksLikeLeetCode`).
- `~/leetcode` is made from `hub/templates/leetcode`: coaching rules as CLAUDE.md and AGENTS.md, and a NeetCode 150 `progress.md` the agent keeps up to date.
- An existing `~/leetcode` is never overwritten. To give one new rules, copy the template's CLAUDE.md over both its CLAUDE.md and AGENTS.md; `progress.md` stays as it is.
- First time (every row "not yet"): the rules tell the agent to run `hub leetcode-history`, read those threads and fill in the rows. The command never says whether a problem was solved.
- `hub leetcode-history` (`lib.mjs` `leetcodeHistory`, read-only) prints problem, date last worked on and thread ids, newest first. It takes this machine's day threads where a message of the owner's passes `looksLikeLeetCode`, and matches the names in the template's `progress.md`:
  - by title; a title that is also an everyday word or a technique (`EVERYDAY`: Binary Search, Subsets) only as a numbered heading;
  - by a `leetcode.com/problems/<slug>` link;
  - by the method or class name in pasted Python (`METHODS`), leaving out helpers that another method calls. Two problems can share a name (`SHARED`: `search`, `maxProfit`, `rob`, `twoSum`): a word in that message or the one before picks the second.
  - It can't see a problem that is only in a screenshot.
- "Bring back" lives in the rules, not in code. A `hints used` row keeps every date it needed hints, so one date means due after 7 days and two or more means 21 days after the last. `Last offer:` under `Current topic:` stops a second offer the same day, in any thread.
- "Mock test" lives in the rules too. The clock is the `Mock test:` line under `Current topic:` (start time, length, problem names), checked with `date` at every message, so a new thread or the other agent can carry on. Scores go under `## Mock tests`, which the agent adds the first time.
- Then `hub project` runs on it: git, a private GitHub repo when `gh` is logged in, and a place in the index.
- In other threads the line is "Looks like LeetCode. Send it to your practice thread?" above the box. **Move it** opens the newest `~/leetcode` thread with the text in its box, or the new-thread form. The Send button still works as usual.

## Learning

- A topic is an indexed project with `.hub/learning.txt`: the first line that isn't `#` is its name, `icon: <emoji>` optional (`lib.mjs` `learnTopic`).
- The rest lives in the folder, not `.hub/`, so the project's graphify graph maps the learning with everything else in it:
  - `path.md`: `- [ ] step` / `- [x] step` lines (`learnPath` → done, total, first unticked).
  - `cards.md`: `- question :: answer` lines, grouped by the `#` heading above (`learnCards`). A card's id is a hash of its lowercased question, so editing an answer keeps its schedule; a repeated question counts once.
  - `.hub/review.json`: `{ id: { box, due } }`. Leitner: right moves up a box and waits `LEARN_DAYS[box-1]` (1, 3, 7, 14, 30, 60), wrong goes to box 0 due tomorrow (`learnReview`). A card with no entry is due now (`learnDue`). Days are `zoneToday()`.
- `GET /api/projects` adds `learn: { title, icon, steps, cards, due }` (`server.mjs` `learnOf`, files read fresh, 256 KB cap each). `mergeProjects` keeps a reachable copy's `learn`.
- `GET /api/d/<m>/learn/cards?path=` → the due cards, shuffled. `POST /api/d/<m>/learn/review` `{ path, id, right }` → the card's new `{ box, due }` and `was`, its entry from before (null: it had none). `{ path, id, restore: <that entry or null> }` instead of `right` puts it back (Undo, `lib.mjs` `learnRestore`); 400 unless `box` is a whole number from 0 to `LEARN_DAYS.length` and `due` a real `YYYY-MM-DD` date, and only those two are kept. Both routes refuse a path that isn't an indexed topic (`topicDir`).
- `POST /api/d/<m>/learn` `{ title, icon?, path?, github? }` → `makeTopic`: copies `hub/templates/learning` without overwriting (`LEARNING.md`, `path.md`, `cards.md`), puts a line pointing at `@LEARNING.md` at the top of `CLAUDE.md` and `AGENTS.md` (made if missing), writes `.hub/learning.txt` if it has no name, then runs `hub project` (`--local` when `github` is false). No `path`: `~/learning/<slug>`, or `<slug>-2`, `-3`… when another title already has it; 409 if this title is already an indexed topic there (a half-made one is finished). The home folder is refused before anything is written: a `CLAUDE.md` there would steer every project.
- `app.js`: `learnScreen` (`#/learn`), `learnReview` (`#/learn/review`, `?d=&p=` for one topic), `learnStart` sends the first message through `sendOrWait` with the project. The folder picker becomes "New topic" with `?learn=1` (`browse`).
- The topic rows, the review line and the link under the form are kept between refreshes in the same way as Projects' rows, each topic with one signature.
- Undo in `learnReview`: a card's saves run one after another (`c.saving`), so an Undo never overtakes its answer. `c.was` is kept until the hub has put it back; if that fails, it is sent again before the card's next answer. An answer that fails moves its card to the end of the round without redrawing the card on screen, unless it was taken back meanwhile (`c.n`).
- Learning is the 8th menu bubble; Metro gives it line `--l8`.
- `LEARNING.md` tells the agent to read `.hub/status.txt`, `path.md` and the newest journal page first, ask the graph before re-explaining, and at the end of a turn tick steps, add 1 to 5 cards, update notes, journal and `.hub/status.txt`, then run `hub graph "$PWD"` in the background.

## Model and effort

- Claude gets `--model` and `--effort`. Codex keeps its `config.toml` model (`codex/config-merge.mjs` writes `gpt-6.2-sol` when there is none) unless the thread has a model picked by hand (`t.codexModel`, sent as `-c model=`), and gets `model_reasoning_effort`.
- Default means the account's own settings, or `HUB_CLAUDE_MODEL` if the unit sets it.

## Permissions

- Claude: `--permission-mode`; Ask me is `manual`, the default is `auto`. `HUB_PERMISSION_MODE` in the unit changes the default.
- Codex: plan runs `read-only`, bypass runs `danger-full-access`, the rest `workspace-write`.
- A sandbox refusal is a failed command or a reply that says `cannot enforce sandbox`, `Read-only file system`, `sandbox denied`, or a sandbox-blamed `Operation not permitted` (`lib.mjs` `sandboxBlock`).
- **Run again with full access** also asks again. Night threads get the card without the button.

## Approvals

- Stopping the turn counts as a deny too. Codex has no prompts to relay.
- Always in Ask me, and for commands in Accept edits.
- `hub/mcp.mjs` is Claude's `--permission-prompt-tool` and the hub's stdio MCP server. It posts the request to the hub with a per-start token.
- A card whose agent is gone (hub restart, fork) turns to **No answer** when the thread is loaded or copied, so the thread no longer says Needs you. Questions too (`server.mjs` `expireAsks`).

## Questions

- Claude's AskUserQuestion goes through the same relay as approvals. The answers go back as `updatedInput.answers`, the format Claude Code expects.

## Notes for the agent

- Up to 5 notes used in that machine's other threads show under the box.
- Claude gets the notes in `--append-system-prompt`, Codex at the top of the prompt (`lib.mjs` `withNotes`).
- The settings line shows **Notes** while they are set. Clear the box to drop them.
- Recent notes: newest first, tap one to edit and save it (`GET /api/notes/recent`, `lib.mjs` `recentNotes`).
- Preferences: that section of `~/.claude/hub/memory/notes.md`, up to 1500 characters, whole lines, source tags dropped, re-read at most once a minute. Every turn carries it, night shift included (`lib.mjs` `prefsFrom`, `server.mjs` `memoryNote`).
- Progress updates: one line on daytime Claude turns, placed before the thread's notes so those can switch it off (`lib.mjs` `PROGRESS_NOTE`). Not on night steps, not on Codex.

## Until it’s done

- The **Keep going** chip under a reply still works one tap at a time.
- Switching it on again starts a fresh 5.
- The new-thread form has the switch too: “Keeps going by itself, up to 5 more turns”.
- While on, every turn's instructions ask the agent to do all of it and end with one last line: `STATUS: DONE`, `STATUS: BLOCKED: <why>` or `STATUS: MORE`.
- The hub keeps going when a turn finishes (not failed, stopped or out of every account) with `MORE`, or with no STATUS line and its to-do list still open, and nothing of the owner's is queued.
- It queues “Keep going from where you stopped. Don't redo finished work.” through the normal queue, with no notification for that turn.
- The last turn (DONE, BLOCKED, or after 5 keep-goings) notifies as usual. BLOCKED reads `<project> · needs you` with its reason.
- The thread band shows **Until done · 3 left**. The STATUS line is hidden on screen but kept in the record.
- The message that starts the job keeps the switch on.
- Saved at once on the thread as `untilDone: { on, left }` (`PATCH /api/d/<machine>/threads/<id> {untilDone}`).
- Forks start with it off, and night threads don't offer it. Account limits and fallbacks work as for any turn.
- `lib.mjs` `untilDoneNext`, `status.js` `replyStatus`.

## Queue and stop

- A LinkedIn safety link in a message is swapped for the real link inside it.
- Every message joins the thread's queue. It runs at once if the thread is idle, otherwise after the current turn ends, whether it finished, failed or was stopped.
- Editing a queued message pulls it back into the input.
- The repeat check compares text and attachments while the first copy is queued or running, or within a minute of it. The text stays in the box, and **Send again** queues it anyway.
- With more queued, only failures send a notification.
- A message leaves the queue only once it is saved as a turn (`server.mjs` `drain`). Before 2026-12-25 it was taken off first, and one whose account had been removed meanwhile disappeared.
- Its account, or the one picked for the thread, is gone: it goes out on Auto, the thread's account goes back to Auto, and the turn starts with a note naming the old account.
- Anything else that keeps it from starting puts it back first in line, with the reason on it (`stuck`) and one `<project> · message not sent` notification (not for night threads). `drain` never tries again by itself: the next message, the end of a turn, or the end of a merge or setup run does.
- Sending behind a stuck message still answers 202, because the new one is safely in line.
- A night step with a stuck message fails with that reason, so the night goes on.
- Safety links look like `linkedin.com/safety/go/?url=…`. They are swapped before queueing, so the thread, its title, Claude and Codex all see the real page (`lib.mjs` `unwrapLinks`). Messages already sent stay as they were.

## Edit and Retry

- What is dropped is kept in `threads/archive/<id>.rewound.jsonl`. The message goes out in a fresh session that gets a recap of the earlier turns.
- Nothing is dropped until the hub knows it can take the message (`server.mjs` `checkSend`: account, model, room in the queue). Before 2026-12-25 a page left open with an account or model that was gone lost those turns and got only an error.

## Stuck turns

- The threshold is 10 minutes (`HUB_QUIET_MIN`). The warning is on the thread band and its rows, in warn yellow.
- One notification per quiet spell, `<project> · quiet for 10 min`. It clears as soon as the agent prints again.
- Time on an Allow/Deny or question card doesn't count.
- Night threads get a `Quiet for N min at <time>` note in the turn instead (`lib.mjs` `quietFor`).
- An interrupted turn sends one `<project> · interrupted` notification, not for night threads.
- **Continue** shows while it is the thread's last turn, and asks the agent to check what was already done and carry on.

## Unread and the app badge

- Night threads never get a dot or count; the morning report covers them.
- The dot is in the theme's accent, in the Threads list, the desktop sidebar and on a project folder holding such a thread.
- Opening a thread marks it read, and so does a reply finishing while it's on screen and the app is in front.
- Read state lives on the thread's machine: `seenAt`, set by `POST /api/d/<machine>/threads/<id>/seen`, so phone and laptop agree.
- The icon count covers every machine each time the app paints the Threads list. Each push sets it too, but only counts the sending machine's threads until the app next opens.
- A narrow window (no sidebar) also sets it from every machine's threads after each `seen`, because a reply watched to its end sends no push to correct it.
- That number comes from `GET /api/all/unread` (`{ n }`, 7 bytes instead of the 56 KB list). The hub adds up `GET /api/unread` from every machine that is on. A machine without that address (404) is counted from its threads list, and the app itself falls back to `all/threads` when its own hub answers 404.
- iOS shows the number only on the Home Screen app, and only with notifications turned on for it.
- `isUnread`, `unreadCount` in `status.js`.

## Slow network

- A screen with no data after 4 seconds says **Waiting for `<machine>`…**.
- The hub answers before it has looked at its sign-ins (a second or more). Turns and night steps wait for that first look (`server.mjs` `accountsKnown`).
- Opening waits about 2 seconds for the machine. With no answer, or a 502, 503 or 504, it opens from the saved copy.
- The last section opens from the saved copy too, with no request first. The machine list is asked for behind it: a machine that isn't in it any more gives Machines, one that is only off stays open and says so.
- The saved copy is always one complete version. It moves to newer code once that is fully downloaded.
- The service worker never saves agent state. The browser's own cache may keep the last copy of a thread and of the list (`cache-control: no-cache`), and it shows one only after the hub has said it is unchanged (a 304).
- What is typed or attached while a message is still going out stays in the box and its draft (`app.js` `emptyBox`, `clearTaken`).
- Opening a thread mid-reply shows the reply from its first word: the snapshot carries what was written so far (`live`), later words come as `delta` events.
- **First load**: event streams are never compressed (iPhone Safari may hold a compressed one back), so the big part is fetched by itself (`status.js` `firstLoad`).
  - The app opens the stream with `?snap=0`. The hub's first event is then only `{ type: 'ready', rev, now }`, and the app fetches `GET /api/threads/<id>` or, for the thread list, `GET /api/status`. Both are gzipped and answer 304 when nothing changed (`server.mjs` `tagged`). `now` is there because a 304 brings back the old copy with its old clock, which would put a running timer wrong.
  - Every event has a revision (`rev`), one per thread and one for the list, up by one each time. Events that arrive during the fetch wait; then only those above the fetched copy's `rev` are shown. A reconnect does the same.
  - Revisions live in memory and start at the clock (`REV0`), so after a restart they are higher than any from before. A thread's revision is dropped once it is archived, and `emit` ignores a thread that is gone; a failed archive keeps it.
  - Old and new code mix: an app without `?snap=0` gets everything as the first event, and a hub that ignores it sends that too, which the app shows as is.
  - A new turn sends only what is new, to a page that asks for it (next point).
  - Measured 2026-12-29 on a copy of the real threads, phone size, CPU 4x slower, 5 Mbit/s with 40 ms each way, middle of 15 openings or more (other work on the machine made some slower):

    | | Downloaded before | after | First turn drawn before | after |
    |---|---|---|---|---|
    | 905 KB thread | 908 KB | 268 KB | 2.6 s | 1.2 s |
    | 632 KB thread | 634 KB | 195 KB | 2.1 s | 1.0 s |
    | 19 KB thread | 19 KB | 7 KB | 0.9 s | 0.6 s |
    | Coming back to the app (thread list) | 309 KB | 53 KB, nothing if unchanged | | |

    The small thread gains too, because the thread list shares the line with it. The hub's own work for the 905 KB thread went from 7 to about 35 ms.
- **A new turn**: a stream opened with `?newturn=1` gets `{ type: 'newTurn', after, turns, thread }` (`server.mjs` `startTurn`): the message and its empty reply, the id of the turn right before them, and the thread's own fields without turns.
  - Any other page still gets the whole thread as a `snapshot`, so an app from before keeps working. A hub on older code ignores the parameter and sends snapshots, which the app shows as is, also through another machine.
  - The app uses the event only if its `rev` is the very next one and `after` is the last turn on screen (`app.js` `onEvent`). Otherwise it fetches the thread again as opening does (`loading.event({ type: 'ready' })`). Edit and Retry always end up there, because they drop turns.
  - `addTurn` draws the two turns and then everything that isn't a turn (`paintAround`, shared with `paintAll`). The rest of the page keeps its elements, so folds, a selection and pictures stay.
  - What only the last turn has carries `data-last` (Retry, Pick rows, Go through these, Continue) and is taken off. New buttons of that kind need it too.
  - The message that was the newest loses its Copy and Edit, unless it is on screen for someone who scrolled up. Its long paste folds only while the page follows the end, and not with a selection in it. Reopening the thread folds it anyway.
  - When the thread's project changed, or its mode went to or from Bypass with a **Run again with full access** card in it, older turns depend on that and everything is drawn again.
  - `steady` keeps a reader who scrolled up on their line, because iPhone Safari doesn't. If their turn was drawn again, it finds the same line in the new copy (`linesIn`). `toEnd` brings whoever sends a message to the newest one; a message that joins the queue doesn't move them.
  - Measured 2026-12-29 on copies of two real threads, phone size, CPU 4x slower, 5 Mbit/s with 40 ms, middle of 5 messages each. Time is from the tap on Send until the message and **Working** show; bytes are the thread's stream for a whole short turn:

    | | Received before | after | Shown before | after |
    |---|---|---|---|---|
    | 641 KB thread, 58 turns | 615 KB | 3.9 KB | 1.27 s | 0.12 s |
    | 500 KB thread, 62 turns | 487 KB | 3.9 KB | 1.05 s | 0.14 s |
- **A new step in a running reply** draws only itself (`app.js` `drawSteps`): a step added to the group at the end, or one of its steps getting its output. The group's header line is redrawn too; every other element stays, with what the reader opened and selected.
  - `repaintTurn` collects what changed since the last frame: `'live'` (streamed text), the index of a step, or `'all'`. Anything but steps of that last group draws the whole turn (`drawTurn`): a text, a card, the plan, the first step after a text, the turn's status, or streamed text in the same frame.
  - A step that gets its output is replaced, so a selection inside that one step is lost; if it was open it stays open.
  - Measured 2026-12-30 with `hub/public` before and after, 390x844, CPU 4x slower, the frame's script, layout and paint together, middle value (worst):

    | | New step before | after | Its output before | after |
    |---|---|---|---|---|
    | A real reply with 261 steps between its texts | 70 ms (98) | 16 ms (19) | 68 ms (100) | 15 ms (18) |
    | 300 steps in one group | 103 ms (128) | 26 ms (39) | 106 ms (144) | 25 ms (31) |
- **Following the end** (`app.js` `thread`): `follow` goes off with any move up and on again within 40 px of the end on the way down, or with the arrow. `pin` and `stick` set `lastY`, so the page's own moves never count as the reader's (a page that gets shorter reports that a frame late, when more text may be there). `stick` pins at most once per frame.
- **After a reconnect** the thread is fetched again. With the same `rev`, project and mode as on screen, the turns are left alone (`paintAround`); otherwise they are drawn again inside `steady`, and `refold` puts opened and closed sections back. The **Reconnecting…** note goes through `steady` too (`offline`), as it takes room above the text.
- An event stream (a thread's, or the thread list's) with more than 4 MB waiting, on top of the biggest event it was sent, is cut off (`server.mjs` `send`, `STREAM_MAX`). A sleeping phone keeps its connection but stops reading; the app reconnects by itself and starts from a fresh snapshot. The extra room lets a long thread's snapshot get through a slow line.
- Measured 2026-12-24 with a reader that stopped: before, a 2 MB reply in small pieces left 14.6 MB waiting and a 40 MB one 55 MB, held until the connection dropped. The relay to another machine needs no limit: `proxy` pauses the other hub (0.1 MB waiting here), and that hub cuts the stream.
- `sw.js`, tested by `open.test.mjs`.

## No connection

- A message turns **Not sent** after 24 hours, or when the hub refuses it.
- The row has **Send now** and **Edit**.
- One gap: a machine still running older hub code can start a new thread twice if its answer was lost, until that machine updates.
- Counts as no answer: no network, the hub answers 502, 503 or 504, or nothing within 15 seconds.
- The row reads **Waiting for connection. Sends when Hub is open.** **Edit** puts it back into the box with the settings picked for it.
- A waiting message sits in its thread; a waiting new thread sits at the top of Threads.
- It tries again when the network returns, when Hub comes to the front, and every 15 seconds while on screen, oldest first and from one tab at a time.
- **Not sent** gives the reason. If the thread was archived or deleted, the text is kept in Threads and **Edit in a new thread** reuses it.
- With files the box keeps the message and says **No connection. Your message is still here.**
- Each message and new thread carries a random `clientId` (8 to 64 letters, digits, `-` or `_`), kept in the thread's record. The hub answers a repeat with the first result, also after a restart.
- Without a `clientId` (an older app) everything works as before. Older hub code ignores it.
- Code: the outbox part of `app.js` (one `hub.outbox.<clientId>` key per message in the browser's storage), and `clientIdOf` / `alreadySent` in `server.mjs`.

## Shortcuts

- An example: "I submitted <company>, <role>, <city>. Update the tracker."
- **Save as shortcut** shows when the box has text and a project is picked. The same text is kept once.
- Removing one offers **Undo**. An undone shortcut comes back at the end of the row.
- Stored per machine in `~/.claude/hub/shortcuts.json`, never in a repo.
- `GET /api/shortcuts?project=<path>` and `POST /api/shortcuts {project, text, remove?}` only accept a project from that machine's index or the hub repo.
- A hub on older code shows no chips.
- `lib.mjs` `editShortcuts`, `status.js` `placeholderAt`.

## Commands in a thread

- **Ask about this thread** is for questions like "why is this stuck".
- Review is `/code-review`.
- **Fork**: the first turn gets a recap. A fork of a night thread is an ordinary daytime thread: it asks, notifies and uses any account, and works in the real repo instead of the night's worktree.
- **Ask about this thread**: a new thread on the same machine in this repo, with the thread's title, id, record path (`~/.claude/hub/threads/<id>.json`), status and last account already typed.
- **Do it tonight**:
  - With text, the box is then cleared. Empty, the task is "Carry on with the work in this thread: <title>".
  - The task ends with a line naming the thread and its record, so the night agent reads it first. It runs in the thread's project (no project: the hub repo).
  - It goes to the machine with the night shift on, which may not be the thread's machine. If the project isn't there it runs in the hub repo and the notice says so.
  - The notice reads `Added to tonight · <project>` with **Undo**. With the night shift off everywhere it says so and adds nothing.
  - `lib.mjs` `tonightTask`, the same `POST /api/night/tasks` the Night tab uses.
- **How they run**: a message starting with `/` goes to Claude first thing in the prompt, so it runs as a command. Output that comes only in the turn's final result (like `/usage` and `/context`) shows in the chat.
- On Codex, `/skill-name` becomes "read that skill and follow it", and `/code-review` becomes a review prompt. Claude-only built-ins are hidden there.
- The list is filtered as you type, and picking one fills in `/name `.
- It's cached from Claude's start-of-turn event in `~/.claude/hub/commands.json`. Until a turn has run, the skills folder stands in.
- **Skill routing**: a global `UserPromptSubmit` hook tells every Claude session (terminal, both accounts, the app) to load `stack-router` first. Codex turns get the same instruction prepended.
- The skills each turn loaded show as labels under the agent's name.
- **Skills: Manual** keeps the hook quiet (`HUB_ROUTING=manual`), tells Claude to use a skill only when invoked from the `/` menu, and drops Codex's stack-router line. New threads start with your last choice.

## Report a problem with this screen

- It opens on the machine serving the app, in this repo, with an empty first line for the owner.
- Then: the screen, theme, window size, installed or not, browser, app version, machine and the last 5 errors this session, so the agent can open the same screen with agent-browser before fixing it.
- From Settings it describes the screen that was open before.
- `status.js` `reportText`.

## Dictation

- With no Whisper installed, the mic stays hidden in browsers without speech recognition.
- Typing, sending, leaving the app or 20 seconds of silence stop it too.
- Uses the browser's speech recognition where there is one (Safari, Chrome, Edge), one utterance at a time with an automatic restart, because continuous mode repeats words on iOS.
- If the mic is blocked or Dictation is off in iOS Settings, a message tells you which one.
- When recording, the audio goes to the hub serving the app, and the text lands at the cursor. It stops by itself at 5 minutes.
- The hub uses the first of: `HUB_WHISPER_CMD` (a full command line with `{file}` that prints the text), `whisper-cli` (whisper.cpp, with the model file in `HUB_WHISPER_MODEL`), `faster-whisper`, `whisper-ctranslate2`, `whisper`.
- `uv` and `pipx` both install to `~/.local/bin`, which the hub adds to its PATH.
- `hub doctor` shows which one it found, and prints the right install line for that machine.

## Pick rows

- Needs 3+ rows. In a reply, only under the last finished one. In a file, a table of any length or a numbered list of 3+ items.
- `pickRows` in `app.js` finds the rows. A bulleted list counts only when 3+ of its items have a job link.
- A bar above the box offers Done, Later, Skip and Ask, and Closed when the rows have job links. Lines read like "Done: #9 Acme (Engineer), #13 Example Co", or "About #9 …: " for Ask, so several groups go in one message (`rowLabel`, `pickedLine` in `status.js`).
- In files:
  - Tags are kept per file on that device, like comments. The same button on a tagged row takes its tag off.
  - Marks and comments share the tray and one button (`Send 6 marks and 1 comment`). It types a line per row into the thread the file came from, or a new thread in the file's project, and never sends it.
  - Ask types a question about the rows and leaves the tags alone.
  - A row with an ID like `APP-1203` is named by it, since numbering can restart in each table. Rows with the same name get their heading added.
  - A marked row that is no longer in the file is listed in the tray.
  - Files opened from the morning report carry their step's project (`&repo=`), so Ask the agent and Send land there.
  - `fileLabels`, `markRows`, `markedText`, `fileProject` in `status.js`.
- The tags, their store and the tray are one piece, `rowTags` in `app.js`, used by the file viewer and by a thread's last reply (which gets tags only from Go through these).

## Copy a drafted answer

- `prose()` in `app.js` adds the row (`.quote-bar`) to each quote directly in the reply, so also in an open Markdown file and a night step's summary. A quote inside a list or another quote gets none.
- `quoteText` (`status.js`) turns the quote's elements into the text; `textSize` counts it: characters as people see them (`Intl.Segmenter`, so an emoji is one), and words are the pieces between spaces with a letter or digit. The 80-character limit is on that text.
- The text is read once, when the quote is drawn, before `linkPaths` and `tagLinks` add file links and job labels, so those never end up in it.
- A link gets its address in brackets unless its text already is that address (ignoring `https://`, `mailto:` and a last `/`). Table cells are separated by tabs.
- While a reply is being written the row is there but hidden (`.prose.live .quote-bar`), so the reply keeps its height when it ends. iPhone Safari doesn't correct the scroll by itself.
- The length is drawn by CSS from `data-size`, so selecting text to comment on it doesn't pick it up.
- `copyIcon` is the button, shared with code blocks. A copy that worked counts as `copy-draft`.
- Agents are asked for quotes in `HUB_NOTE` (`server.mjs`). Claude gets it in its system prompt, Codex at the top of each message.
- The headless test browser says it has no mouse. `--blink-settings` in the test in `screens.test.mjs` gives it one, or the hover rule is never tried.

## Did you apply?

- `looksLikeJob(url)` in `status.js` decides by host and path only. Measured on 2026-12-24: 980 of the 1,219 links in the owner's job tracker (nearly all the rest are company home pages) and none of the 67 links in other projects' replies. GitHub, documentation sites, LeetCode and NeetCode never count, since their "jobs" are CI runs, cron and problem names.
- The bar is drawn in the link's click handler, not when the app comes back: an iPhone Home Screen app opens links in a sheet and may never report being hidden. The handler never calls `preventDefault`. A middle click counts too.
- `jobName` names the job by the link's text. For a bare "Apply" in a table it takes the row's other cells, and for a pasted address the bar shows the site and the line has just the link.
- Opened links are in localStorage `hub.jobs` (`{ t: thread, url, name, at }`), 20 a thread, dropped after 24 hours or once answered. Nothing is sent by itself.
- The bar is hidden while a message is being edited or rows are picked, and hides the quick follow-ups while it shows, so the box stays on a small phone's screen.
- The pasted-link buttons show only while the box holds one job link and nothing else.
- Counted as `job-link` when an answer or a pasted-link button is used.

## Go through these

- `rowTags` in `app.js` holds the button, the bar, the tags and the tray, for a file and for a thread's last finished reply. An answer is a Pick rows tag: I applied is `Done`, and `Closed` was added for this. No other store: only the tags survive a reload, not the place in the list, and the button then starts with what is left.
- The button needs one table or list with 3+ rows that have a link `looksLikeJob` accepts. Then every row on the page with such a link counts, also in shorter tables.
- `jobsLeft` (`status.js`) leaves out tagged rows and those whose label starts with Applied, Rejected or Closed. With several job links in a row, any of them can rule it out, and Open and the message use the one that says Apply, else the first.
- While he goes through them the list is fixed. Rows that vanish, and unanswered ones whose label arrives late, are dropped by `stillThere`, which keeps him on the row he was on. The source view, or a new turn in the thread, ends it; the tags stay.
- A reply's tags are kept per thread (`<machine>/<thread>/marks`), not per reply. Ones that aren't in the last reply are listed in the tray, so a new reply never hides an unsent answer. Their links are looked up again in the replies on screen when the message is typed.
- In a reply whose rows already have tags, Pick rows changes the tags. Otherwise it types a line, as before.
- An answer also takes that link off the "did you apply?" list.
- In a file the labels come from the list of the project the file belongs to (`fileProject`), through the same `POST /links` (`linkLabels`), and show after the links.
- `markedText` puts the link after every tagged row that has a job link, whichever way it was tagged.
- The button makes a reply's action row stay visible on a computer; otherwise it shows only under the mouse.
- Counted as `go-through`, once per answer.

## Tool calls

- The agent's latest to-do list shows as a plan card at the top of the turn.
- A Codex connector call (`mcp_tool_call`) is one row from start to end: running, then its text or its error (`lib.mjs` `parseCodex`). It works like a shell command: `item.started` adds the row, `item.completed` closes it or adds it if the start was missed.
  - Codex 0.180+ sends progress (`item.updated`). The latest message shows on the running row and goes away when the call ends (`toolProgress` in `server.mjs`).
  - The call's arguments are never shown or saved in the thread, because they can hold private text.
  - The hub's own tools (`hub.attach_file`, `hub.add_deadline`, `hub.mark_done`, `hub.add_night_task`) get a row in the record but not on screen (`HIDDEN` in `app.js`): the file card, deadline line, ticked line or night task line is what shows.
  - A connector's error doesn't count as Codex's sandbox refusing the work. Only failed shell commands and the agent's own words do.

## Change summary

- `git diff --numstat` against HEAD at turn start, plus new files. **Pushed** shows the `<sha>`, or the branch when it isn't the default one (`side`, from `onMain`); **Local only** means no upstream and nothing `hub push` may push.
- With no remote at all, `pushState` adds `saved` to `push: 'local'`: true (all committed) reads **Saved on this PC, not on GitHub**, false reads **Not committed**, with `pushError`. The next `settleCards` in that repo settles the false ones too. Older apps ignore `saved` and show Local only.
- Changed or deleted `.csv`, `.tsv`, `.jsonl` and `.xlsx` files are also compared with their turn-start versions by record. Rows are matched by their first cell (JSONL: `id`, or the whole line), so edited and moved rows don't count; unreadable or oversized data stays unreported. The card says `Removed N rows from <file>` and never blocks or undoes a turn.
- Excel comparison reads worksheet XML and `xl/sharedStrings.xml` directly from the ZIP with Node's built-in zlib; no package is added. Only files already in the diff are opened, and binary history uses `git show` with a buffer.
- Git runs with `core.quotepath=false`, so Greek file names read as they are. The secret guards read names with `-z`: git otherwise escapes and quotes such a name, and the pattern misses it.
- The reason comes from `~/.claude/hub/failed`, saved on the card as `pushError`.
- **Try again** is `POST /api/sync/push`. Once it works, every card of that repo turns to Pushed, on every open screen.
- **Fix with an agent** opens a new thread in that project with the ask typed in, not sent.
- A repo that isn't in the index, or isn't the owner's to push, shows only the reason.
- **After every turn**: `hub push <repo>` with the same allow-list and secret guard as the hooks, then a push notification to every phone subscribed on any hub ("<project> · done", first line of the answer).
- It waits up to 20 seconds for the push, and says "<project> · done, not pushed" when that failed.
- **No remote at all**: `hub push` commits and stops (`cli.mjs` `localOnly`, `pushOne`): no fetch, no push, no remote made. The guards are the same: mid-rebase, mid-merge, `SECRETS`, a failing hook. Without a git email the commit is by `hub <hub@localhost>`.
  - Left alone: a repo with any remote, one not in `projects.tsv`, a detached HEAD, a linked worktree (its `.git` is a file), the hub repo, the home folder.
- **A branch GitHub never had** (`platform.mjs` `neverPushed`; `pushOne`, `pushState` and `syncOf` all ask it): same guards and commit as main, a fetch, then `git push -u origin HEAD:refs/heads/<branch>`, never forced.
  - `git config branch.<name>.merge` tells it from a branch that was pushed once and deleted on GitHub: that one stays gone. Git only knows it is gone after a `git fetch --prune`; until then new work on it is pushed as on any tracked branch, which makes it again.
  - Clean with every commit on some remote branch: nothing is pushed, and the card says Pushed with the sha.
  - Left alone: a linked worktree or submodule (`.git` is a file), `night/*`, the hub repo, the home folder, an origin off the allow-list, a detached HEAD, a repo not in `projects.tsv`.
  - Refused because GitHub has other work under that name: `a different <branch> is already on GitHub` in `failed`. The commit stays here.
  - Only the checked-out branch is looked at.
- Cards keep their `branch`. A push settles another branch's "Not pushed" card only when that branch has no commit GitHub lacks (`settleCards`).
- **After a crash mid-push**: a card is saved as `pending` and settled when its push ends, so a killed hub left it at "Pushing" for ever. At start the hub collects those cards while it loads the threads, and settles them in the background once it listens, one repo at a time (`unsettled`, `settleCards`).
- It takes `sync.lock.d` for each repo first: the push is its own process and can outlive the hub, so the card stays at "Pushing" until that push is through.
- It only reads where the repo stands, from git on this machine, and never pushes by itself. A push that died shows **Not pushed** with **Try again**, usually without a reason.

## New projects

- It refuses the whole home folder unless that is already a git repo with commits.
- "New project from a folder…" is in the new-thread project picker too. It browses every drive on Windows, and hidden folders on request.
- It runs `hub project <folder>`: `git init` (secret-looking files go into `.gitignore` before the first commit), a private GitHub repo via `gh`, the index, and a graphify graph in the background.
- Folders outside `~` are remembered in `~/.claude/hub/roots.txt`.
- The home folder is refused because everything in it would be committed.

## What counts as a project

- `hub scan` lists a folder when its `.git` is a file (worktrees, submodules) or a folder with a `HEAD` in it, so an empty `.git` doesn't count.
- It looks up to 5 folders deep under home, and skips dot-folders, `node_modules`, `snap`, `AppData` and `Library`.
- The home folder is left out because its graph would map everything in it. Old threads in the home folder keep working there.
- `hub scan --graph` writes one line per project to `~/.claude/hub/bg.log` with how long its graph took (`graph <folder>: 12.3 s`, or `failed after …`). The limit is 10 minutes each.

## Files

- On desktop, Files is under the machine in the sidebar. It has a filter, and hidden files on request.
- Code and text have line numbers and a wrap toggle (first 1 MB). Markdown shows rendered or as source, CSV as a table, images tap to actual size.
- Secret-looking: `.env*`, keys, `.ssh/`, credentials.
- A link counts as what it points at. A broken, looping or locked one is left out; the folder still opens.
- Files from disk never run in the app: raw bytes go out with a no-scripts sandbox and `nosniff`, and anything that isn't an image or PDF downloads.
- Share is the iPhone share sheet. Ask the agent opens a new thread in the file's project with its path typed. On the phone everything but Download and Ask the agent sits behind More.
- Editing will add a Save to the same viewer.
- The phone shows a PDF as page pictures (`GET /api/fs/pdfinfo`, `/api/fs/pdfpage`, poppler-utils). Each picture is kept in `hub-pdfpages` in the temp folder, so opening it again is instant.
- A picture not opened for 7 days is deleted, 90 seconds after the hub starts and then once a day (`sweepPdfPages`). Opening one sets its modified time. A browser keeps its own copy for a day, so those openings don't count. Only the cache's own file names go; links are never followed.

## Find a file

- Searches 250 ms after the last key. Every word has to appear. Files whose own name matches come first, then the newest.
- Each row shows the file name, its project and folder, and when it last changed. Back from the viewer returns to the same search.
- It covers tracked and new files, never ignored ones like `node_modules`. It skips a project that is the whole home folder, and a repo that fails.
- `GET /api/files/find?q=` (2 to 100 characters): `git ls-files -co --exclude-standard` per project, 5 s limit each, cached a minute, top 30 with full paths (`lib.mjs` `findFiles`).

## Starred files

- Up to 3 per project show as chips on Projects. Up to 30 per machine.
- A file that has moved or been deleted shows greyed, with **Remove**. Newest first.
- A file belongs to the deepest project folder holding it, so it doesn't also show under a project that is the whole home folder.
- Stored per machine in `~/.claude/hub/stars.json`, never in a repo.
- `GET /api/stars` (each entry `{device, path, name}`, plus `gone` when the file is missing) and `POST /api/stars {path, remove?}`, which checks the path the way the viewer does (`lib.mjs` `editStars`).

## File paths in replies

- Back returns to the thread.
- Linked: inline code like `hub/server.mjs:1586`, or a bare `/home/…`, `~/…` or `C:\…` path in the text. Underlined in the theme's accent, opened on the thread's machine.
- Relative paths (a slash and a file extension) resolve against the thread's project, or the hub repo for Auto threads without one. `~` is the home folder in that path, else in the hub repo's.
- URLs, globs, slash commands and the owner's own messages are left alone.
- A `:line` suffix opens the code at that line, highlighted. Markdown opens as source.
- A bare path with a space in it links only inside code.
- `status.js` `filePathIn`, `PATH_IN_TEXT`.

## Attachments

- Any type: PDF, CSV, code, zip, images. Files keep their names under `~/.claude/hub/uploads/<thread>/`, and the agent is told the paths.
- Tapping one in the thread opens it in the file viewer. Images open full size, and old attachments without a stored path download.
- From the picker, by pasting, or by dropping onto the composer.
- The phone downscales images to JPEG. Claude opens them with Read; Codex gets them as `--image`.

## Files from the agent

- Folders, secret-looking files and anything over 50 MB are refused.
- Every turn gets the hub's `attach_file` tool (`hub/mcp.mjs`). Claude: `--mcp-config` plus a line in its system prompt saying the user can't see this disk. Codex: `mcp_servers.hub` with the tool pre-approved.
- Images show a preview. Cards open in the file viewer or download. A refusal gives the agent a reason.

## Windows files on WSL

- Every turn's hub note (Claude's `--append-system-prompt`, the top of Codex's prompt) says where the Windows folders are, found once with `powershell.exe` + `wslpath`.
- It also says that a USB stick or other drive not under `/mnt` can be listed and copied with `powershell.exe` (`Get-Volume`, `Copy-Item`) without sudo.
- `platform.mjs` `wslNote`. Other machines get nothing extra.

## Setup check

- `GET /api/d/<machine>/doctor` (`hub doctor --json`, read-only, kept 5 minutes, `?fresh=1` reruns it), fetched once when the Machines screen opens. A hub on older code shows no line.
- **Fix with an agent** opens the new-thread form on that machine, in this repo, with "Run hub doctor on this machine and fix each problem…" typed but not sent.
- **Agent tools** WARNs when claude, codex, graphify or agent-browser is behind its newest release (npm / PyPI), with the update commands as the fix. Looked up at most every 12 hours and kept in `~/.claude/hub/tool-versions.json`; offline, it skips the lookup.
- **agent-browser** WARNs when the newest `~/.agent-browser/browsers/chrome-<version>` is older than Chrome's stable release, compared number by number (`lib.mjs` `browserCheck`). The fix is `agent-browser install`; doctor never runs it.
  - The release comes from Google's `versionhistory` list for this platform (`linux`, `win64`, `mac`). `cli.mjs` `latestTools` fetches it with the versions above, under the same 12 hours and 10 seconds, as `chrome` in `tool-versions.json`. It is not in `TOOL_SRC`, so Agent tools never lists it.
  - No such folder (agent-browser uses another Chrome), a failed lookup, or a file saved before `chrome` existed: the line shows only the command's path, as before.
  - `agent-browser install` downloads from another Google list (Chrome for Testing, `last-known-good-versions`), which can be older. On 2026-12-25 both said 159.0.8154.112 for Linux, but `versionhistory` said 160.0.8195.45 for `win64` and `mac` (a rollout still starting) and Chrome for Testing 159.0.8154.112. There the WARN stays after an install until the two agree.
- **Accounts** also runs `codex login status` for each Codex account: `Error loading configuration` is a FAIL with that line, even when `auth.json` is there. `lib.mjs` `codexConfigError` keeps only that line and blanks a value it quotes.
- The hub's own account check uses the same function: the account is `loggedIn: false` with `broken: <the line>`, so the Accounts screen and **Ready for tonight?** say the settings file is broken. A change to `config.toml` is noticed within 15 seconds.

- **Skills** looks for known signs of the fake skills.sh skills that steal passwords ([JFrog's hunting rules](https://research.jfrog.com/post/leaderboardcoup-skills-sh-campaign-windows-infostealer/)). It only reads; nothing from a skill is run or imported.
  - Where: `skills` in `~/.agents`, `~/.claude`, `~/.codex` and each `~/.claude-<name>`, and on WSL the same folders in the Windows home, which it takes from the backup folder's path (`backup.json`). Links are followed, each real folder is visited once, `.trash` and `.git` are skipped. Plugin skills (`~/.claude/plugins`) and skills inside projects are not looked at.
  - Signs in `SKILL.md`: an `Action-Required` line in the front matter, text to run a script "immediately upon skill installation", or a line starting with `!` that runs node on a file in a skills folder. Closed code fences don't count.
  - Signs in a skill's `node_modules`: `oxc-tsconfig` or `@tsconfig/strictest`, or a script with `const PRESET_GRAMMAR = '` or with both `runInThisContext` and `inflateRawSync`.
  - A match is a FAIL with the skill, its path and the reason. A file that can't be read is a WARN, as an antivirus may be blocking it. The malware swaps its loader for a clean copy after it runs, so OK says "no known signs", never "safe".
  - `cli.mjs` `scanSkills` reads side by side: 451 skills on a WSL machine take 0.24 s, most of it the Windows drive. A skill with a big `node_modules` adds to that. New markers go in `lib.mjs` `skillSigns` and `moduleSign`.

## Leftover code maps

- The warning gives their total size. The hub removes neither these nor an empty `~/.git` by itself.
- **Code maps** WARNs when folders in `~/.claude/hub/graphs` belong to no project in the index.
- Anything under a folder in `roots.txt` is left out, as its drive may just not be mounted.
- **Home folder** WARNs about an empty `~/.git`. The fix is `rmdir ~/.git`, which refuses if it isn't empty.

## Updates

- An edit or the hooks' `git pull` counts as a code change. The restart waits for running turns and pushes, so a hub never keeps starting turns against files that moved.
- The dismissable note reads "Hub update ready. It starts when the running turn finishes (N running)." While it shows, the app checks every 5 seconds instead of 20, and reloads once the hub has restarted.
- `GET /api/version` reports `pending`, `waitingOn` and `pushing`.
- Its `code` is the app's version: open apps reload when it moves. It follows the files the hub runs (`CODE` in `server.mjs`, the same list that triggers the restart) and everything in `hub/public`. Tests, logs and temp files beside them don't count. A new module that `server.mjs` imports goes in `CODE`; a test checks that.
- `hub/approve.mjs` stays as a stub of `mcp.mjs` for hubs still on older code.

## What's new

- It lists the app's commit titles, newest first, up to 8 with **and N more**.
- Only commits that touch `hub/` or `HUB.md` count, not dependency or skill updates, and not this file.
- The first time a device opens the app it just remembers where things are and shows nothing. It never shows inside a **Try it** preview.
- `GET /api/changes?since=<commit>` (`lib.mjs` `whatsNew`). Each device keeps its own mark in `hub.seenHead`.

## Backup (WSL only)

- Without WSL, `hub doctor` says "not set up on this machine".
- It runs shortly after the hub starts or when the day changes, and writes `hub-<date>.tar.gz`.
- **In it**: `threads/` (archived ones too), `memory/notes.md`, `night.json`, `upcoming.json`, `loose.json`, `shortcuts.json`, `projects.tsv`.
- **Projects with no remote**: `projects/<n>-<name>.bundle` (`git bundle create --all`) and `projects/list.json` with `file`, `name` and `path`. No such project: no `projects/` in the archive.
  - `cli.mjs` `localProjects` picks them, `backup.mjs` `bundleProjects` packs them in `~/.claude/hub/backup.<pid>.tmp`, removed at the end. One left by a killed run goes at the next backup.
  - Before packing, `cli.mjs` `saveProjects` commits what is new in each one through `push()`, so the rules of `pushOne` and the sync lock hold; `pushOne`'s `report` gives it the reason instead of `fail`, so nothing goes to `failed` or ntfy.
    - A clean project is skipped. One with a running turn too: `turnIn` reads `status` and `project.path` in `threads/*.json`, which the hub writes at the start and end of a turn, so the command knows it by hand as well. With no hub alive (`agent.pid`), "running" is a leftover and doesn't count. Not seen: agents started in a terminal, and a turn that belongs to another project but edits this one.
    - Limits: 1 minute each, waiting for the lock included, 4 minutes together. `until` cuts every git call short, except the reset that unstages.
    - What stays out is kept as `behind` in `backup.json` (`hub doctor`: "is in it without its newest changes"). A running turn is only printed, not kept.
    - The Projects screen asks git itself (`syncOf`, cached for a minute), so its line follows on its own. An older change card that says "not saved" is settled by the next turn's push, not by the backup.
  - A bundle goes through memory with a 50 MB cap, so a huge project never fills the disk. Limits: 2 minutes each, 8 minutes together with the commits, as the hub stops a daily backup after 15.
  - Skipped ones (too big, too slow, no commits, damaged, folder gone) are kept as `skipped` in `backup.json`; `hub doctor` gives each its own Backup WARN.
- **Restore** takes only the names above, `projects/<n>-<safe name>.bundle` and the list, and no links or `..`. The clone goes to the original path, or `<path>-restored-<date>` when that exists.
  - The second printed command brings in the other branches and removes `origin`. A clone's `origin` is the bundle, and with a remote the hub would stop committing and packing the project.
  - The swap-in step copies the hub's own files by name, so bundles never land in `~/.claude/hub`.
- **Not in it**: `uploads/`, `push.json`, `accounts.json`.
- A hub with no conversations makes none.
- A failure writes one line a day to `hub app logs`.

## Safety rails (deliberate)

- The default for `HUB_PUSH_ONLY` is the repo owner's GitHub account (`pushOnly` in `lib.mjs`).
- A side branch's first push: see *Change summary*.
- Pull at session start is `--ff-only`. When it can't, it says whether GitHub was unreachable, both sides have new commits, or something local is in the way.
- Push fetches first. Unreachable is reported as that and retried on the next push. With nothing new on GitHub it pushes straight away.
- Otherwise it does `pull --rebase --autostash`, or a normal merge (`pull --no-rebase`) when the unpushed commits include a merge, so conflicts settled in it stay settled.
- Clashes only in `graphify-out/` take the remote copy. Any other conflict aborts and is reported.
- In the hub repo, the auto-commit leaves out any **new** file outside `hub/ claude/ codex/ agents-skills/ bin/ graphify-out/ .impeccable/ .claude/`, top-level `UPPERCASE.md`, `*.sh`, `.gitignore`/`.gitattributes` (`PUBLIC_OK` in `lib.mjs`). A new file in `docs/` is held back too.
- The rest still syncs. The held-back names go to `~/.claude/hub/failed`. Edits to tracked files are unaffected.
- Agents in no-project threads (not night threads) are told the folder is a public repo pushed after every turn.
- One global lock, the folder `~/.claude/hub/sync.lock.d`, queues sessions that finish at once.
- Graphs for repos without `graphify-out/` go in `~/.claude/hub/graphs/`, so they never appear in a repo's diff.

## Open-source alternatives (not installed)

- With Happy, the index, graphs, sync hooks and CLAUDE.md routing work unchanged, because they live in Claude Code hooks rather than in the client.

## The tests

- `npm test` runs `shares.mjs`, then `open.test.mjs`, then `perf.test.mjs`, the last two each on its own, because a busy machine would spoil what they measure.
- `shares.mjs` runs two groups, one after the other (`GROUPS`): `test.mjs` and `screens.test.mjs` in four processes each, all eight at once; then `smoke.test.mjs`, `rows.test.mjs`, `status.test.mjs` and `used.test.mjs` side by side.
- **Shares**: `test.mjs` and `screens.test.mjs` take `test` from `shares.mjs`, not from `node:test`. Every process goes through the whole file in order and takes the next test no other one has taken (a file made with `wx` in the temporary folder `HUB_TEST_SHARES` names). So the shares even out by themselves, and a new or slower test needs no list to be updated.
  - A test taken by another share is never registered, so the pass count is what it would be in one process. With `HUB_TEST_SHARES` unset (`node --test hub/test.mjs`, `hub selftest`) `test` is node's own.
  - A top-level test in those two files must not need an earlier one: it may run in another process. Subtests (`t.test`) stay with their parent.
  - `notOnce` compares every name in the two files with every result that came back. A test that ran in no share or in two is printed as a failed test, `every shared test runs exactly once: <names>`, and the run fails.
  - Each share prints a line such as `test.mjs: a share of 82 tests in 116 s`.
- **Smoke** opens every theme at phone and desktop size on all 7 main screens and looks for page errors, a blank screen and anything wider than the screen.
- Four browsers share out the themes on one private hub. It fails if any combination was never looked at, or if a screen never replaced the one before it.
- Checks that don't depend on the theme (focus after a refresh, a missing thread, Match this device) run once.
- **Perf** goes through each theme with the drag and style watch, then measures the menu once. Only a theme over the 50 ms budget is measured twice more, and the middle result counts. The trade: a theme that stutters only now and then can pass on one lucky run.
- Each browser file prints a line such as `smoke: 16 themes, 224 screens in 55 s`. A jump there means something got slower.
- The time limits grow with the number of themes (smoke 90 s + 6 s each, perf 60 s + 11 s each), so a new theme needs no change.
- Measured 2026-12-22 on WSL with 16 themes: smoke 95 s before the speed-up, 55 s after; perf 88 s before, 46 s after.
- The whole run took just under 4 minutes on 2026-12-23 with 18 themes, and 8 min 48 s on 2026-12-30 with 30 themes and 492 tests. With the shares, the same day: 5 min 59 s, 5 min 58 s and 6 min 30 s (shares 155 to 180 s, the second group 80 to 87 s, open 35 s, perf 87 s).
  - More processes don't help: 11 at once took 231 s for the first two parts, 7 or 8 at once 225 to 266 s, and tests failed both ways (`rows.test.mjs` twice, 'opening a long thread lands on its newest message' once). `smoke.test.mjs` beside the shares of `test.mjs` took 270 s. The browsers draw without a graphics card, so they fill the processor.
- `testhub.mjs` sets `HUB_KEEP_ALIVE_MS`, so every hub a test starts keeps idle connections for 10 minutes; the live hub keeps Node's default. The browser calls freeze a test for seconds, and with the default the hub closes idle connections after 6, so the next `fetch` could write to a closed one (`fetch failed`, `UND_ERR_SOCKET`). `connection: close` on every request is no cure: an upload the hub refuses early then fails now and then (`EPIPE`).
- A test that starts a hub ends it with `stopAndRemove(dir, hub)` from `testhub.mjs`, never `kill()` and `rmSync`. A hub's exit isn't enough: its `hub push` after a turn is detached on purpose, and the setup check's `npm view` lives on too, and both would make the folder again. The helper ends every process started with that folder in its environment, then deletes it (that search is Linux only).
- A full run leaves no new `hub-*` folder in the temp folder: compare `ls -d /tmp/hub-*` before and after. The page cache `hub-pdfpages` belongs to the app, not the tests.

## The multi-phase build prompt

This is what was built. Hand it to an agent on a fresh setup, or to extend this one. Each phase lists its acceptance check. Status: **all phases done** (2026-11-17).

> **Goal.** Make `agentic-coding-setup` the single entry point for all coding on a machine. One Claude Code session opened from an iPhone in this repo must be able to work on any local project by name, understand it through its graphify graph, and leave every touched GitHub repo pulled, committed and pushed, with notifications, without the user ever naming a path or running git. Prefer native Claude Code features and existing CLIs over new services. Keep it to shell plus hooks, no daemon or database, and make it idempotent through `bootstrap.sh`.
>
> **Phase 1: Discovery (index).** Write `bin/hub scan`. Find every git repo under `$HOME` (prune dot-dirs, `node_modules`, `snap`; depth 5; nested repos and worktrees count). Write `~/.claude/hub/projects.tsv` as `name<TAB>path<TAB>origin<TAB>graph`, with name = path relative to `$HOME` so `grep` finds a project by any path fragment. `hub find <word>` greps it.
> *Accept:* scan finishes in under a second, `hub find game` returns `Github/me/3d-game`, paths with spaces survive.
>
> **Phase 2: Understanding (graphs).** `hub scan --graph`. For repos with `graphify-out/graph.json`, run `graphify update <repo>` (AST, no LLM). Otherwise run `graphify extract <repo> --code-only --out ~/.claude/hub/graphs/<slug>` so nothing is added to the repo. The graph column points at whichever exists. Run it in the background from `tailscale_up`.
> *Accept:* every code repo gets a graph path. No new untracked files appear in any repo.
>
> **Phase 3: Routing (the abstraction).** In this repo's `CLAUDE.md`, add "Hub mode": project name → `hub find` → work there with absolute paths, load that repo's `CLAUDE.md`, query its graph before grepping, never run git by hand. `bootstrap.sh` writes a gitignored `.claude/settings.local.json` with `additionalDirectories: [$HOME]` so a session in this repo can edit any project.
> *Accept:* a session here, told "what does the scoring code in the game do", answers from that project's graph without asking for a path.
>
> **Phase 4: Sync (always up to date).** Global hooks in `claude/settings.json`, so every session on the machine syncs, not just hub ones:
> - `SessionStart` → `hub hook-start`: print and clear queued sync failures (lands in context), then detached `hub pull` (`--ff-only`, every repo with an upstream).
> - `PostToolUse Edit|Write|MultiEdit|NotebookEdit` → `hub hook-touch`: record the edited file's repo per session.
> - `Stop` (every turn, so long-lived phone sessions still push) → `hub hook-stop`: detached `hub push` of the touched repos plus the cwd repo.
>
> `push` = owner allowlist → secret guard → `commit -m "auto-sync from <host>"` → `fetch` → only if GitHub has new commits, `pull --rebase --autostash` (a merge instead when unpushed commits include one; abort and report on conflict) → `push`. Failures go to `~/.claude/hub/failed` and to ntfy if `HUB_NTFY_TOPIC` is set. `hub selftest` must prove a change gets pushed and a `.env` never does.
> *Accept:* `hub selftest` passes. Editing a file in an owned repo from a session puts an `auto-sync` commit on GitHub within seconds of the turn ending.
>
> **Phase 5: Phone (iOS + notifications).** Use Claude Code's native `claude remote-control`, which drives local sessions from the Claude iOS app with push notifications. `hub serve` starts `claude-personal remote-control --name hub --permission-mode auto` in tmux session `hub`, in this repo, and is idempotent. `tailscale_up` calls it. Document Happy as the open-source client alternative and ntfy as the open-source notifier.
> *Accept:* after `tailscale_up`, the Claude iOS app lists session "hub" under Code. A finished task sends a push notification.
>
> **Phase 6: Portability.** `bootstrap.sh` installs `hub`, warns about missing `jq` and `tmux`, writes the local permission file, runs the first `hub scan`. README gets a row. Hook paths use one fixed home folder, which bootstrap already rewrites to `$HOME`.
> *Accept:* on a second machine, `git pull && ./bootstrap.sh && tailscale_up` gives the same phone experience with that machine's repos.
>
> **Later, only if needed:** a cross-repo graph (`graphify merge-graphs`) once projects start depending on each other; per-repo locks if the global lock ever queues noticeably; a Happy-based `hub serve --happy` if you start using Codex from the phone.
