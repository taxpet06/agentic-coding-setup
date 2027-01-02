# Project hub: phone → any machine → any project

This is the owner's guide: what each thing does, and how to use it or set it up.
How it works inside is in [docs/hub-internals.md](docs/hub-internals.md), under the same headings.

There are two ways in from your iPhone. Both use the same project list, code graphs and git sync.

- **Hub app** (`hub/`): one Home Screen app for every machine on your tailnet running the hub, with its projects, conversations and how much of each agent account is left. You say "fix the camera jitter in <project>". The machine finds the repo, runs the agent, commits, pushes and notifies you.
- **Remote Control** (`hub serve`): Claude Code's own remote, in the Claude iOS app. Use it when you want to approve tool calls one by one.

## Contents

- [Use it](#use-it)
- [Use it from a computer](#use-it-from-a-computer)
- [Night shift](#night-shift-work-while-you-sleep)
- [One address](#one-address-one-home-screen-icon-for-every-machine)
- [What every machine shares](#what-every-machine-shares)
- [Accounts](#accounts)
- [Threads](#threads)
- [Projects and files](#projects-and-files)
- [Learning](#learning)
- [Keeping it healthy](#keeping-it-healthy)
- [Backup](#backup-wsl-only)
- [Safety rails](#safety-rails-deliberate)
- [Open-source alternatives](#open-source-alternatives-not-installed)
- [For agents and developers](#for-agents-and-developers)

## Use it

| When | Do |
|---|---|
| Once per tailnet | Tailscale admin → [DNS](https://login.tailscale.com/admin/dns) → **HTTPS Certificates → Enable**. iOS only installs web apps and delivers their notifications over HTTPS |
| Once per machine | Run `./bootstrap.sh`, then log in once each: `claude-personal`, `claude-school`, `codex login` |
| Each time, Linux | `tailscale_up`. It starts `hub app`, `hub serve` and a background graph refresh |
| Each time, Windows | Sign in to Tailscale from the tray, then `hub app` and `hub serve` |
| Once per phone | Open the `https://<machine>.<tailnet>.ts.net/` link that `hub app` prints in Safari → Share → **Add to Home Screen**. Open Hub from the Home Screen → **Notifications → Turn on** |
| On the phone | Hub → **Threads** tab → **+** → "do X for <project>". Project and account default to Auto. Follow-ups go in the same thread |
| Sync problems on your phone too (optional) | Install the ntfy iOS app, subscribe to a long random topic, and put `export HUB_NTFY_TOPIC=<topic>` in `~/.bashrc` |

About `./bootstrap.sh`:

- It installs `hub` and its hooks, the `$HOME` permission, the first project list and the app's dependencies.
- On Windows, run it in Git Bash. It also installs Node, Claude Code, uv and Tailscale.
- `tmux` is optional on Linux.
- It updates the shared instructions for Claude (`~/.claude/CLAUDE.md`) and Codex (`~/.codex/AGENTS.md`). Lines you added there yourself stay, at the end of the file.
- Those instructions tell both agents not to choose a skill by its skills.sh rank, install count or audit badge, and to install only from a GitHub `owner/repo` you named or already use.

### Commands

They work on Linux, macOS and Windows.

| Command | What it does |
|---|---|
| `hub app [stop\|logs]` | Starts the app on this machine, stops it, or shows its log |
| `hub serve` | Starts Remote Control |
| `hub scan [--graph]` | Rebuilds the project list, and the code graphs too with `--graph` |
| `hub find <word>` | Finds a project by any part of its path |
| `hub project <folder>` | Turns a folder into a project |
| `hub graph <folder>` | Builds or refreshes one project's code graph |
| `hub pull` | Updates every repo from GitHub |
| `hub push <repo>...` | Commits and pushes your own repos |
| `hub backup [list]`, `hub restore <date>` | See [Backup](#backup-wsl-only) |
| `hub doctor` | Checks the setup and changes nothing: one OK / WARN / FAIL line per check, each with its fix |
| `hub leetcode-history` | Lists the NeetCode 150 problems in this machine's threads, with dates. Changes nothing |
| `hub selftest` | Tests the sync, the secret guard and the app's logic |

## Use it from a computer

- **On the machine running the hub**: `hub app`, then open http://localhost:7787 in any browser. No Tailscale needed. On a shared computer, `HUB_LOCAL=0` in the service turns that off.
- **From any other computer**: install Tailscale, sign in to your tailnet, then open `https://<machine>.<tailnet>.ts.net`. Every hub shows up in the sidebar, whichever one you open.
- **Not on the public internet, on purpose**: the hub runs agents that can edit and push your code. It only answers your Tailscale identity or the local machine, and refuses Tailscale Funnel traffic.

### Navigation

- Tap the Hub logo (top left on the phone, top of the sidebar on desktop, where hovering works too). Every section springs out around it as bubbles: Machines, Threads, Projects, Accounts, Night, Files, Settings.
- Tap a bubble to go there.
- Threads and Projects cover every machine at once. Accounts, Night and Files show the machine you opened last.
- Opening Hub again brings back the section you were in last, with its machine and night report. After a thread or a file, that is the section you were in before it. Each device keeps its own.
- If that machine is no longer on your tailnet, Hub opens on Machines.

### Themes and motion

In **Settings**. Each device, and each address you open the hub at, keeps its own choice.

- **Match this device** is the default on a new device: one theme in light mode and another in dark mode, switching when the system does. **In light mode** and **In dark mode** pick the two.
- **The themes**: Default, DORFic, Sumi, Riso, Kintsugi, Borealis, Doodle, Banknote, Vitrail, Metro, Koi, Calibre, Jacquard and Papercut each have a light and a dark version. Aero and Orrery come in one.
- A theme added since you last opened Settings says **New**.
- The app loads only the theme you use, and saves the others in the background so you can switch without a connection. If a theme can't load, the one you have stays and a note says so.
- **Motion**: Match this device keeps animations quiet when the system asks for less motion (Windows Animation effects off, iOS Reduce Motion). Full motion plays them all regardless.

### What the hub remembers

- **Settings → Memory** shows the long-term notes the night shift keeps about your preferences, decisions, people and projects, and open threads. Each line has its date and source thread.
- The **×** on a line turns into a red **Delete** for 4 seconds. Tapping it removes that line and nothing else.
- **Pick up** on an open thread reopens the thread it came from, or starts a new one with the line typed but not sent.
- **Old Claude threads** keep their full memory for a year after you last used them. The conversations are plain text files on that computer; to keep them longer or shorter, change the number after `cleanupPeriodDays` in `claude/settings.json` (it counts days).

### What you use

- Settings shows how often you use each feature through the machine this app comes from, as a number per day. It never records text, names, paths or times.
- A switch turns it off, and **Clear** empties it, both for that machine only. Counts are kept for 60 days.
- The counts stay on your own machines, and the one that works at night reads them.
- The night adds up every machine's counts to improve what you use and suggest removing the rest. It starts once 7 days have counts.

### Desktop layout

- From 1000px wide, machines, account meters and threads sit in a sidebar.
- Enter sends, Shift+Enter adds a line.
- To install it as an app with notifications: Chrome, Edge or Firefox → address bar → Install.

## Night shift (work while you sleep)

On the **Night** tab, pick the machine at the top, turn the night shift on, and set when you sleep and wake up and your time zone (automatic, or pick one). The machine with the green dot works at night. Switching it on for another machine moves it there.

Each night it works through this list, in this order. Steps in different projects run side by side, each on its own account, so a long one doesn't hold up the rest. Steps in the same project take turns:

1. Your tasks for tonight from **Up next**, then your **Repeating** tasks.
2. Update dependencies and skills: the copies in this repo only, each compared with its original GitHub repo. Nothing is installed on the machine, and nothing comes from the skills.sh list.
3. Hunt bugs and slow spots in the Hub app, with phone and desktop screenshots compared against the night before. A separate agent then checks the before and after pictures and answers pass, fail or can't tell; what a picture can't show is tried in the running app. If that check wasn't possible, the report says what was missing.
4. Look for new tools: a shortlist with a verdict each. Nothing is installed.
5. Check every project: sync problems, dependency audits, tests in throwaway copies, where you left off, and which lines in **Coming up** and **Loose ends** are already done.
6. Remember what it learned, in private notes that never go in a repo.
7. Find improvements: ideas join **Up next** and get built the same night, up to three rounds while there's time and usage.

- After 30 days, finished night threads are archived so old night work no longer slows the thread lists.

**Start now** runs a night shift until the next wake-up. **Stop** ends it and writes the report. Every step is also a normal thread, so you can watch it live.

### Up next and Repeating

- **Up next** has one list per project. Tap a task to change it or move it to another project.
- A task that failed stays at the end of its project's list, with `Failed on Dec 27`, the reason and two buttons:
  - **Try again** puts it back in line. If a night is running, it joins that night.
  - **Remove** takes it off for good. There is no Undo, as with the other tasks here.
  - It goes away by itself when a newer task with the same name, or for the same question, is in line or done.
- A task that failed only because the internet was gone or Claude couldn't start goes back in line by itself when the next night starts. This happens once per task; after that it waits for you.
- **Do it tonight** in a thread's **/** panel adds a task without leaving the thread.
- Or ask any daytime Claude or Codex thread, such as "check every job opening each night". The thread shows `Added to the night shift: <task> · Every night · Recruiting`. Tap the text to open the Night tab. **Undo** takes the task off again.
- You can also ask it to make a waiting one-off task repeat. The one-off goes away, and **Undo** brings it back.
- **Repeating** tasks run until you remove them, each with a switch to pause it.
- Steps 2 to 7 are under **Repeating → Built in**. Turn one off to skip it until you turn it back on.

### Which nights

- The line under each repeating task and built-in step says when it runs, such as `Every night` or `Saturdays`. Tap it for seven day buttons.
- A night belongs to the evening it starts in: 1:00 on Sunday is Saturday night.

### Ready for tonight?

- A card at the top of the Night tab checks what a night needs: times, accounts, disk space, updates, and whether the machine stays awake with the lid closed.
- One green line means all is well. Otherwise each problem says what to fix. The check never changes anything.
- When tasks are set to an account that can't be used, one yellow line says so: `2 jobs can’t run tonight: Claude personal is signed out`. It has **Sign in** and the command to copy, and goes away once you've signed in.
  - Such a task also says `Waits for Claude personal, signed out` in **Up next** or **Repeating**.
  - It says the same kind of thing for an account that is no longer on this machine, or whose sign-in ends before the night starts.

### Test before bedtime

- 45 minutes before a scheduled night, the hub sends one tiny request on each Claude account that is logged in, so a broken setup shows up while you're still awake.
- If no Claude account starts, you get one notification: `Tonight’s night shift won’t start`, with the reason. If only some fail, it's a warning on the card.
- If tonight's tasks need an account that is signed out, you get `2 jobs can’t run tonight`, with the account and the first task. Tap it to open **Accounts** and sign in.
  - It comes once per sign-out, not every evening. After you sign in, the next sign-out gets its own.
  - If you sign in later, even while the night is working, the tasks still run that night.

### When Claude can't start

- If two steps in a row fail before doing anything, with the same error, the night pauses and says **Paused: Claude couldn’t start**, with the error and the time of the next try.
- It tries again every 20 minutes and carries on once a step gets going.

### When the internet goes

- The night pauses as soon as one job fails because this computer has no internet. The Night tab says **Paused: no internet since 2:20 AM**, and **It carries on by itself.**
- The hub checks once a minute. When the internet is back, a job that hadn't started starts fresh, and a half done one carries on in the same thread.
- No waiting job is marked failed because of it. If the internet stays away until 40 minutes before you wake up, the jobs left wait for the next night.
- The report says when it was gone: `No internet from 2:20 AM to 5:10 AM`, or `No internet from 2:20 AM, so 9 jobs wait for the next night`.
- One exception: a job that had already run out of time and was only writing its ending keeps the result it had.

### Stays awake

While a night runs, the machine doesn't go to sleep. The screen can still turn off.

### Usage

- Steps run on whichever account still has night budget and isn't busy with another step: the Claude account with the least of its week used goes first, and Codex comes last. A step on Codex can open a browser, take screenshots and run npm too.
- A usage window that refills before you wake up may be used to the end. Any other, the weekly window included, stops at the cap you set (50% by default).
- When every account is capped, the night waits for the next reset.
- The **Account** picker makes a task run on one account only, say the one that can read your Gmail.

### Quiet

- Night threads never ask you anything. Questions and permission prompts are declined and listed in the report.
- The night sends one notification, `Morning report`, 15 minutes before wake-up. A night you started by hand sends it when it ends. Tap it to open the report. It says what matters most first and leaves out the rest:
  1. Why the night couldn't work: Claude couldn't start, no job finished, or the internet was gone and jobs were left.
  2. What is due today, in its own words: `Due today: Send the Globex form and 2 more.` With nothing due today, what is overdue.
  3. How many other lines in the report need you: `3 more things need you.` **Nice to do** and lines you ticked, answered or put off don't count.
  4. How many jobs failed or ran out of time.
  5. With none of these: `All 12 jobs finished. Nothing needs you.`
- It names the computer only if you have more than one hub. The 9:00 `Due today` reminders still come.

### Nothing lands on main by itself

- Night work goes on a separate branch, `night/<date>`, in its own copy of each repo. It is never pushed by itself.
- If you haven't merged a night, the next one builds on it and says `Also contains the night of <date>, not merged yet`. Merging the newer night merges both.

### Morning report

- It's at the top of the Night tab: each step's summary, screenshots, changes and usage, plus a PDF. The last 30 days are under it.
- Each finished step shows its result in one sentence under its title, or why it failed. Tap the row for the full summary.
- A task that wasn't reached says what it waits for, with the reason: `waiting for Claude personal, signed out`. The night's own reason says it too: `2 jobs need Claude personal, which is signed out.`
- When a night had to choose while you were away, its step has a closed **Assumptions** fold with up to three short reasons. `None.` creates no fold.
- A step may work for 2 hours. It is told when it has to be finished, and if it is still going then, it gets one last short turn of up to 10 minutes to write its ending. The report shows it in yellow as `Ran out of time: finished part of it`, with what it did, what it has for you and what is **Left to do**. If that last turn fails too, the step is shown as failed.
- What is left carries on by itself: a repeating task starts from there the next time it runs, and a one-off task stays in **Up next** until it is finished (it says `ran out of time, carries on next`). Remove it there if you don't want the rest.
- The latest unmerged report has a small **Try again** button on a failed step when its worktree is still free. It reuses that step's original thread, project, branch and worktree; it does not appear for an older, merged, private-copy or running report.
- When a changed CSV, TSV, JSONL or Excel file has fewer records than before, the change card says how many rows disappeared. It is only a notice; the Hub does not undo the change.
- The PDF starts with **In short**: what needs you, whether the night merges, then one line per step. Steps that didn't finish come first, in red (yellow when they ran out of time). Tap a line to jump to that step's full part.
- The PDF and the screenshots need a browser on that machine. Run `agent-browser install --with-deps` once.

### Review and merge

- **Review and merge** opens a thread that walks you through the branch and asks before merging.
- Turn on **Merge by itself if the review finds nothing serious** above it, and the button says **Review, then merge**. The thread still reviews, tests and shows you everything, then merges and pushes without asking.
  - It may fix small, clear bugs first and test again.
  - It stops before merging and asks one yes-or-no question when something isn't right:
    - two versions clash;
    - tests keep failing or couldn't run;
    - your own rows or files disappeared without a reason;
    - it touches who can get in, permission prompts, pushing, sign-ins or a new package;
    - a step you left out can't be taken out cleanly;
    - it found a bigger bug, or it isn't sure.
  - A question shows the thread as **Needs you** and sends a notification. Skipping it, or no answer within an hour, means no. If Codex did the review, it can't show a question card: the thread reads **Done**, and its message starts with `Not merged`.
  - If one project is fine and another isn't, it merges the good one and asks about the other.
  - Its last message starts with `Merged and pushed` or `Not merged` and the reason.
  - The switch is off until you turn it on, and each device remembers its own.
- Each step that changed code has a **Keep** switch. Turn one off and the review thread takes that step out before merging.
- To leave out a step of an included older night, review that night first.
- Ideas you turn down aren't proposed again unless the night can say what is different.
- Under the merge check, one line answers whether you have to do anything on your computers:
  - `Nothing to do on your computers after merging.`, or a closed line such as `After merging: 1 computer needs a command`. Tap it for a line per machine and a **Copy** button for the command. Run it in this repo's folder on that machine.
  - Linux and Mac machines apply a new setup by themselves. Windows ones need `./bootstrap.sh` in Git Bash. A machine that is off is named too, since the hub couldn't ask it.
  - After the merge the same place shows how each machine is really doing. A machine's line goes away once it has applied the new setup, and `Nothing to do on your computers.` means they all have.
  - The review thread says the same at the end, and the PDF shows it as it was when the report was written.

### Does it still merge?

- When a night ends, the hub tries the merge without touching main. The report says so for each repo, for example `Merges cleanly · 146 tests pass` or `Clashes with main in app.css, app.js`. Yellow means there is something to look at.
- Clashes that are only in the code map (`graphify-out/`, which the computer makes and rebuilds) don't stop a merge. The night's copy of those files is used and the line says so: `Merges cleanly (8 code map files taken from the night)`. A clash in any other file is still a clash.
- For the hub repo it also runs the tests on the merged result, when there is time before you wake up.
- If 1 to 3 tests fail, it runs them all once more. When everything passes the second time, the line says which test needed it, for example `Merges cleanly · 268 tests pass (1 needed a second try: Coming up…)`, and **Merge now** stays available.
- If anything fails the second time, every test that failed in either run counts as a failure.

### Merge now

- Merges the night with one confirmation and no agent.
- It shows only when the hub's own check says it is safe: every step is kept, everything merges cleanly and the hub's tests passed. Otherwise a grey line says why it's off.
- Changes waiting in the live folder are saved first. If that makes code map files clash, it takes the night's copy of them and carries on. With any other clash it stops and leaves the live folder as it was.
- It never forces, resets, stashes or deletes to get past a problem.

### Try it

- When a night changed the app's look, **Try it** opens that version with your live data, under a banner with a way back.

### For you

- The report gathers what needs you at the top: a push, a payment, a deadline, a login, a decision. In the PDF, a line with a deadline shows its date.
- **Do it** opens a new thread already filled in. Nothing is sent until you tap Start. If a message you typed there was never sent, a note says it was replaced, and **Undo** brings it back.
- A line that asks you to apply for a job has **Prepare answers** instead, here and in **Coming up**, **Loose ends** and **Sort them**. It opens a new thread in that line's project with a request typed in: find the form's questions, and write each answer ready to paste.
  - You read it and press **Start**; nothing is sent before that. The box grows with the message, so you can read it first.
  - The agent is told to use only what your project already knows about you, to say what is missing, and never to guess a date, a skill or a work-permission answer.
  - It never makes an account, fills in the form or sends it. If the form sits behind a login, it asks you for screenshots of the questions.
  - Each answer comes in its own quote with a [Copy button](#copy-a-drafted-answer), and is saved in the project for the next form.
  - A line that names several jobs starts with the first one still open. A coding test keeps **Do it** and **Practise first**, and a line the night already sorted keeps **Do it**.
- The tick box marks one done on every device.
- A line about one page, such as a job posting, a form or a bill, has **Open**, which goes straight there in a new tab. It works the same in **Coming up**, **Loose ends** and **Sort them**.
  - Once you've opened a job, the row also offers **I applied**. It ticks the line, so its reminders stop, and opens a new thread in that project with "I applied to …" and the link typed in. You send it, and the tracker knows too. It waits there for a day on that device.
  - A line that names several jobs has no Open. Neither does one joined from lines with different links: **Split** gives each its own back.
- Lines you can skip without losing anything, such as a tool to try, wait in a closed **Nice to do** list under the others, with the same buttons. They stay in that report and never join **Loose ends**. The PDF's first page only counts them; the lines come after it.
- A line that a plain yes or no settles has **Yes**, **No** and **Not now** instead, here and in **Loose ends**. **Ask about it** opens the filled-in thread.
  - **Yes** puts the job on the night list, in that line's project. It runs with the usual night rules: on the night branch, with no pushing, paying or installing.
  - **No** means the nights won't ask again. **Not now** still brings it back after two weeks.
  - Both have **Undo**. A Yes can't be undone once the night has started on it.
  - Yes needs the night shift to be on for that machine. If it isn't, the hub says so and nothing changes.

### One list, no repeats

- Lines that ask for the same thing are merged into one. Lines a later step dealt with move to a closed **Already sorted by the night** section.

### Coming up

- Dated items stay at the top of the **Threads** screen until you tick them, each with how long is left.
- You get a notification at 9:00 two days before the date and another on the day, if notifications are on.
- The list shows the next 3 lines you can still do in time, or all of them when more than 3 are due today or tomorrow. **N more** opens the rest.
- Lines whose date has passed wait together in one closed row, such as `6 past their date`, with the newest under it: `latest: Send the Globex form, yesterday`.
  - Open it and every line has its usual buttons. Give one a new date and it goes back to the list.
  - **Take all 6 off**, at the end of the row, removes them in one go. **Undo** brings them back. If one can't be saved, it stays and the notice says so.
  - One overdue line on its own stays in the list, after what is due today and tomorrow.
  - They still leave by themselves 7 days after their date.
- Job applications due in more than 2 days share one closed row, such as `24 job applications`, with the first one under it: `next: Globex’s internship in Leeds, in 5 days`. So a bill or an event isn't lost among them.
  - Tap the row to open it. Every line inside has its usual buttons, and the row stays open until you close it or leave the screen.
  - An application due within 2 days is in the list itself, with everything else. An overdue one is with the lines past their date.
  - With fewer than 4 of them there is no row. A line the hub isn't sure about stays in the list.
  - Reminders come as before.
- An item about a coding test also has **Practise first**. It opens a new thread with a request for a mock test typed in; you press **Start**. See [LeetCode practice](#leetcode-practice).
- A Claude sign-in that ends within 7 days gets one line from the hub, with **Sign in** and the command to copy. See [When a sign-in ends](#when-a-sign-in-ends). It has no tick: it leaves by itself once you've signed in again.
- **Check every project** looks at the 15 open lines due soonest each night. One it can prove is done, such as an application your job tracker shows as sent, leaves the list and sends no more reminders.
  - It isn't gone: a closed row at the end says `2 sorted by the night`. Open it to see each line and what the night saw.
  - **Undo** puts a line back, reminders included, and no later night sorts that line again.
  - A line that names several jobs stays until every one is done. Sorted lines leave after 7 days, like ticked ones.
  - It also looks for missing links, here and in **Loose ends**: when your job tracker has exactly one open job that a line can mean, the line gets its **Open**. A link that's already there is never changed.

### Loose ends

- For-you items without a date carry over too (all but the **Nice to do** ones), in a closed **Loose ends** section on the Night tab. Each has a tick, **Do it** (or [**Prepare answers**](#for-you) for a job) and **Not now**, or **Yes** and **No** when it's a question.
- A ticked item isn't reopened for 14 days. One nobody touches leaves after 30.
- With 5 or more open, **Sort them** at the top of the section goes through them one at a time, the one you haven't seen for longest first.
  - Each card has **Done**, **Not now**, **Keep** and **Do it** (**Prepare answers** for a job), and **Open** when the line has a link. A question also has **Yes** and **No**, and **Ask about it** instead of Do it.
  - **Keep** means you still need it: it goes to the back, and its 30 days start again.
  - **Undo** takes back your last answer. If the hub can't save one, that card comes back and says why.
  - **Stop** (or Escape) brings the list back. Next time it carries on with the ones you haven't answered. Do it opens a new thread, so it counts as a stop, and that line waits for you.
- When a night ends, lines that ask for the same task are joined into one row that says `3 joined`. Tap it to see every wording. **Split** separates them for good.
- **Check every project** also looks at up to 15 open lines a night, in turn, starting with those about merging, pushing or committing. What it can prove is done moves to the bottom of the list as `Sorted by: Check every project`, and you can still tick it. The evidence for each line is in that step's `audit.md`.

### Repeats in other words

- Coming up items due the same day that ask for the same task are joined into one row that says `4 joined`.
- Tap the date to see all the wordings. **Split** separates them for good.

### Deadlines from a thread or from you

- Ask any daytime thread to remind you, or let it note a real date it finds. The thread shows `Added to Coming up: …` with **Undo**.
- Tell a daytime thread you finished something ("I submitted the Globex one") and it can tick that line off in **Coming up** or **Loose ends**, so the reminders stop. The thread shows `Ticked off: …` with **Undo**.
  - It ticks a line only when you finished everything in it. A line that names three companies stays open after the first one.
  - It only sees the lists on the machine the thread runs on. Claude sign-in lines still go by themselves.
- On Threads, **Add a deadline** saves one yourself. Tap an item's date to change its text or date, or to remove it.
- A date you set stays, even if a later night repeats the old one.

## One address (one Home Screen icon for every machine)

Each machine's own address (`https://<machine>.<tailnet>.ts.net`) only opens while that machine is on. A [Tailscale Service](https://tailscale.com/kb/1552/tailscale-services) gives you one name, `https://hub.<tailnet>.ts.net`, and sends you to whichever machine is on.

It is free on every plan (up to 10 Services). The machines need Tailscale 1.86 or later, and the iPhone a current Tailscale app.

### Set it up

Once per tailnet, in the [Tailscale admin console](https://login.tailscale.com/admin):

1. **Update first.** Every machine must run this version of the hub once *before* it's tagged, so it can save you as its owner.
   - Check with `cat ~/.claude/hub/owner.json` on each machine.
   - A machine tagged without that file lets nobody in remotely until you write it by hand there: `echo '{ "login": "<your tailnet login>" }' > ~/.claude/hub/owner.json`. It's picked up within 30 seconds.
2. **HTTPS certificates** on: [DNS](https://login.tailscale.com/admin/dns) → HTTPS Certificates → Enable. Already done if a machine address works on the phone.
3. **Policy file** ([Access controls](https://login.tailscale.com/admin/acls)). Merge this into the blocks already there rather than adding second copies:
   ```json
   "tagOwners":     { "tag:hub": ["autogroup:admin"] },
   "autoApprovers": { "services": { "svc:hub": ["tag:hub"] } },
   "grants":        [{ "src": ["autogroup:member"], "dst": ["svc:hub"], "ip": ["443"] },
                     { "src": ["tag:hub"], "dst": ["tag:hub"], "ip": ["7787"] }]
   ```
   The second grant lets tagged hub machines reach each other. Without it each machine shows only itself.
4. **Define the Service**: [Services](https://login.tailscale.com/admin/services) → Define a Service → name `hub`, endpoint `tcp:443`.

Once per machine:

1. [Machines](https://login.tailscale.com/admin/machines) → the machine → ⋯ → Edit ACL tags → `tag:hub` → Save.
2. On the machine: `hub app`. It prints `Shared address: https://hub.<tailnet>.ts.net/`, and still serves the machine's own address.
   - On Windows, run it in Git Bash. The first time, it needs PowerShell opened with "Run as administrator", to create the task that starts the hub at sign-in.
   - If it says approval is needed, approve the machine on the Service's page, or check the `autoApprovers` rule.
3. `hub app stop` takes the machine out of the Service before stopping it.

On the iPhone:

1. Update the Tailscale app and make sure it's connected.
2. Open `https://hub.<tailnet>.ts.net` in Safari → Share → Add to Home Screen → open Hub from the Home Screen.
3. **Notifications → Turn on**. A test arrives right away.
4. Delete the old per-machine Hub icons.

If the app says "Only the tailnet owner can use this hub" on the shared address, Tailscale isn't passing your login through. Keep using a machine address and tell the agent.

### Who gets in

Only browsers carrying your tailnet login, and other hubs that are yours or tagged `tag:hub`. Only a tailnet admin can apply that tag.

## What every machine shares

### Threads and Projects toolbar

A search box and, when more than one machine is on, machine chips: **All machines** or one. Both tabs share the choice. Machines that are off aren't shown.

### Threads tab

- **By project** (the default) shows the last 24 hours, plus anything working or waiting on you. **History** is every thread, newest first.
- A project folder opens by itself while a thread in it works or needs you, and closes when that ends. Tap a folder to open or close it yourself, and it stays that way on this device.
- Search matches titles, projects and machine names. From 3 characters it also searches what was said, and opening a match jumps to that message.
- The night shift's own threads are hidden until you turn on the **Night** chip. One that needs you always shows.
- The **pin** on a row keeps that thread in **Pinned** at the top of the tab, in the order you pinned, up to 8. It also stays in its usual place below. Tap the pin again to unpin it, or use **Pin thread** in the thread's **/** panel. Pins stay on the device you made them on.

### Thread names

- Tap a thread's title to rename it.
- When a thread's first reply finishes on a Claude account, the hub gives it a short name. It never replaces a name you gave.

### Projects tab

- Copies of one repo on several machines are one row. Tap it to start a thread, and pick the machine under **Start on**.

### Project status line

A project can keep `.hub/status.txt`. Its first line shows under the project's name on Projects.

### Project topic words

A project can keep `.hub/words.txt`: words or short phrases, separated by commas or new lines, at most 50. An Auto thread whose first message says one of them runs in that project.

### Project links

A project can keep `.hub/links.txt`: one link a line, then a tab, then a short label such as `Applied Dec 23 · APP-1220`. In that project's threads the Hub shows the label by itself, with no message to an agent:

- as a small tag after a job link in a finished reply
- above the two buttons when you paste a job link on its own. **Not on this project’s list** means only that: the list can be behind.

The labels are looked up again when a turn ends. If two lines say different things about one job, nothing shows.

### Is it on GitHub?

- Each Projects row says in yellow what isn't safe on GitHub yet: `3 files not committed`, `2 commits not pushed`, `branch new-menu not pushed` (that branch was never on GitHub) or `local only` (some commits aren't on GitHub at all, and the hub won't push them by itself). Nothing extra means all your work is pushed.
- Files the code map rebuilds by itself (`graphify-out/`) aren't counted, so yellow always means your own work. They still go to GitHub with the next push.
- A project with no GitHub address says `saved on this PC, not on GitHub` once all your work in it is committed.
- Your own repos get **Push now**. If it fails, the reason shows in red with **Fix with an agent**.

### Are its GitHub runs failing?

When a project's GitHub Actions keep failing, its row says so in red, with **Fix with an agent**. This needs `gh` logged in.

### Same code

- A push of this repo reaches every other hub at once, and an open app reloads onto it by itself, never while you're typing, dictating or have attachments waiting to be sent.
- Each machine card shows the version that hub runs, with a yellow `behind` when another machine has a newer one.

### Same setup

- When an update changes the setup files, the hub runs `./bootstrap.sh` once by itself, when nothing else is running. The machine card says how it went, and names a step that failed.
- Windows hubs don't run it. The card says `New setup: run ./bootstrap.sh in Git Bash`, and so does the night's report ([Review and merge](#review-and-merge)).

### Same repos

Every turn starts by updating its repo from GitHub. If that isn't possible, the turn says so and works on that machine's copy.

### Notifications from any machine

Turning notifications on through one hub covers all of them, even when that one is off.

A reply that finishes while you're looking at its thread sends no notification. "Looking" means Hub is in front and you touched, typed, scrolled or moved the mouse in the last minute. A window left open while you're away still buzzes your phone. These always notify, also while you're looking: a failed turn, `done, not pushed`, `done, not saved`, "needs you", "Claude asks", a stuck or interrupted turn, reminders, sign-ins and the morning report.

If the computer has no internet when a deadline reminder, a sign-in reminder or the morning report is due, it sends it once the connection is back.

- It tries again every 5 minutes. If several waited, you get one notification: `Due today: Send the Globex form, and 3 more. This PC was offline.` Tap it to open **Threads**.
- What no longer helps is left out: a line you ticked, removed or moved, a day that is over, a sign-in you renewed, a report you already used or one from before a newer night.
- `Due in 2 days` becomes `Due tomorrow` if it goes out a day late. Late reminders wait until 9:00, so none buzzes you at night.
- Nothing is sent twice. If the connection breaks in the middle of sending, that one isn't tried again.
- A phone that is off gets these three when it's back on, as long as they still help, for up to a day. Other notifications are kept for an hour.

## Accounts

### Which account runs

- Claude accounts go first, in order, and Codex last. An account at 90% of its 5-hour window hands over early, and a rejected one is skipped until its reset.
- The thread goes back to Claude as soon as one has room.
- Each switch shows in the thread, saying who took over and why. The conversation carries across.

### Any number of accounts

- Each machine finds its own accounts.
- **Add a Claude account**: run `node ~/agentic-coding-setup/hub/claude-profile.mjs <name>` and type `/login` once.
- **Add a Codex account**: `CODEX_HOME=~/.codex-<name> codex login`.
- **Change the order**: `~/.claude/hub/accounts.order`, one id per line, e.g. `school`, `personal`, `codex-lab`.

### When a sign-in ends

- **Accounts** shows when each Claude sign-in runs out on that machine, and the desktop sidebar shows the earliest one.
- From 7 days before, and when an account is signed out, it has a **Sign in** button. It works from any device, for an account on any of your machines:
  1. Tap **Sign in**, then **Open the sign-in page**. Sign in to that account there and copy the code the page shows.
  2. Come back to Hub, paste the code and tap **Finish**. Hub says `Signed in as …`: check that it's the right account.
  - The two steps are still there if the phone reloaded Hub meanwhile. The link works for 10 minutes; after that, tap **Start again**.
  - A code that is cut off or refused says so under the box.
  - The command is there too, to copy and run on that machine: `CLAUDE_CONFIG_DIR=~/.claude-<name> claude auth login`. A machine with an older Hub shows only that.
- You get one notification 3 days before and one on the last day.
- **Coming up** shows it too, one line per account. If the account is already signed out, the line says so and stays until you sign in.
- Agents' own notes about the same sign-in are hidden. A note you wrote, or one about another machine or another job as well, stays.

### When Codex can't start

**Accounts** says so when the Codex settings file on that machine is broken, and gives the command to copy: `./bootstrap.sh` takes out settings that are in there twice. `hub doctor` shows the exact line.

## Threads

### Routing

- A thread pinned to a project runs there. An Auto thread finds the project from your first message.
- A project named in the message beats one matched only by its topic words.
- With no match it runs in this repo.

### LeetCode practice

- An Auto thread that looks like LeetCode runs in `~/leetcode`, with coaching rules and a NeetCode 150 progress list.
- The first time, it reads your old practice threads on that machine, fills in the list, and asks you what's wrong with it.
- A problem you needed hints for comes back after 7 days, and 21 days after that if you needed hints again. Solve it alone and it's done.
- "What next?" offers at most one of those before the next new problem. Say no and it won't ask again that day.
- Ask for a **mock test** to practise under time: 2 problems in 45 minutes or 3 in 90, all given at once, with no hints and no word on whether your code is right. It tells you the time left whenever you write.
- Write "done" when you finish; it can't message you when the time runs out. Then it runs your code, shows what breaks it, names one idea to review per problem and saves the score in `progress.md`.
- It is practice only: it won't help with a question from a real test you are taking.
- The hub never changes a `~/leetcode` you already have. To give it the newest rules, run these two lines in this repo's folder. They replace any changes you made to those two files; your progress list stays as it is.

  ```
  cp hub/templates/leetcode/CLAUDE.md ~/leetcode/CLAUDE.md
  cp hub/templates/leetcode/CLAUDE.md ~/leetcode/AGENTS.md
  ```
- Anywhere else, typing LeetCode offers **Move it** to your practice thread or **Send here**.

### Model and effort

Chosen per thread in the composer and kept until you change them. The model applies to Claude turns; Codex keeps its own.

### Permissions

- Per thread: Auto mode, Ask me, Accept edits, Plan only, Bypass permissions. New threads start in Auto mode. Set `HUB_PERMISSION_MODE` in the service to change that.
- When Codex's sandbox refuses the work, a card quotes why and offers **Run again with full access**, which switches the thread to Bypass.

### Approvals

When Claude needs permission, the thread shows an Allow/Deny card and the phone gets a "needs you" notification. The agent waits up to an hour. No answer counts as a deny. If the hub restarts while a card waits, it turns to **No answer**; press **Continue** and Claude picks up from there.

### Questions

When Claude asks something, tap an option (several where it says Pick any) or write your own, then **Send answer**. **Skip** lets it decide. The phone gets a "Claude asks" notification.

### Notes for the agent

- Standing instructions per thread, up to 2000 characters, such as "hints only, no full solutions". Every turn carries them, also after an account switch or a fork.
- Notes from other threads show under the box. Tap one to reuse it.
- Every turn also follows the Preferences from the hub's memory. A thread's own notes and your latest message win if they disagree.

### Until it’s done

- A switch per thread, off by default, for big jobs that otherwise stop halfway. The agent keeps going by itself, up to 5 more turns, and the thread shows how many are left.
- It switches off when the job ends or gets blocked, when you press Stop, or when you send your own message after it has kept going by itself.

### Queue and stop

- Messages sent during a turn wait and run after it. You can edit or remove them while they wait.
- A waiting message whose account was removed goes out on Auto, and a note in the reply says so.
- One that can't start stays first in line and you get a notification with the reason. To try again, send another message, or edit the waiting one.
- While a turn runs and the input is empty, the send button is Stop.
- Sending the exact same message twice within a minute asks first: **You just sent this. Send it again?**

### Edit and Retry

**Edit** on a sent message, or **Retry** on the last reply, drops that message and everything after it and sends it again. Files the agent already changed stay changed.

### Stuck turns

- A turn that prints nothing for 10 minutes shows **No output for N min**, and the phone gets one notification.
- A turn cut off by a hub restart is marked **Interrupted**, with a **Continue** button.

### Unread and the app badge

A small dot marks a thread that finished or needs you since you last opened it. The Home Screen icon shows the count, once notifications are on.

### Slow network

On a bad signal, Hub opens from the copy saved on your phone after about 2 seconds, on the section you were in last. Threads and the thread list are sent compressed, so a long thread shows about twice as fast as before.

Sending a message sends each open page only the new message, not the whole conversation again. In a long thread it shows in about a tenth of a second instead of more than a second. Sending takes you to the newest message, even if you had scrolled up. A message sent from another device doesn't move you, and folds you opened and text you selected stay as they are.

Scroll up while a reply is being written and you stay where you are; the arrow, or scrolling back down to the end, follows the reply again. A dropped connection doesn't move you either, and sections you opened stay open.

### No connection

- A text message or new thread that can't be sent waits on that device and goes out when Hub is open and back online. It can't arrive twice.
- Nothing goes out while Hub is closed: an iPhone web app can't send in the background.
- After 24 hours it stops trying, says **Not sent** and waits for you.
- Messages with pictures or files aren't stored. They stay in the box.

### Shortcuts

- Saved first messages per project, up to 6, shown as chips in the new-thread form. Tapping one fills the box and selects the first `<…>` part, so you type only what changes.
- **Save as shortcut** keeps what you typed. Long-press a chip to remove it, or use its x on desktop.

### Commands in a thread

- The **/** button, or typing `/`, opens a panel with quick actions and every skill and command that machine's Claude has. Picking one fills it in for you to add instructions.
- **Quick actions**: Compact, Context, Usage, Review, Fork thread, Ask about this thread, Do it tonight, Pin thread.
- **Fork** makes a new thread with the history so far. **Ask about this thread** opens a new one about it.
- **Do it tonight** adds what you typed to **Up next**, or carries on with the thread if the box is empty.
- You can also ask in your own words, "do this every Saturday night". If the night shift is off, or on for another machine, the agent says so and adds nothing.
- **Skills: Manual** makes a thread use a skill only when you pick it from this menu.
- Claude sees the `gsd-*` and reel skills by name only, so there is room for the other skills' descriptions; they all still run. To give one its description back, delete its line under `skillOverrides` in `~/.claude/settings.json`, then run `./capture.sh` to save the change to this repo.

### Report a problem with this screen

In the quick actions and at the bottom of Settings. It fills in a new thread with the screen's details. Add a line and tap Start.

### Dictation

- The mic types what you say into the box, live. Tap it again to stop.
- In browsers without speech recognition (Helium, Firefox) it records up to 5 minutes, and a local Whisper on the hub turns it into text. The audio never leaves the tailnet.
- To turn that on: `uv tool install whisper-ctranslate2`, or `pipx install whisper-ctranslate2`, then reload the app. It's free and downloads its model on first use.

### Pick rows

- Under a reply with a table or numbered list, **Pick rows** makes the rows tappable. Done, Later, Skip and Ask each type a line about them, without sending.
- Markdown and CSV files have it too. There, Done, Later and Skip put a tag on the row, kept on that device until you send them. Rows with job links also have Closed.

### Copy a drafted answer

- When the agent writes something for you to paste elsewhere (a form answer, an email, a message), it puts each piece in its own quote. A quote of 80 characters or more has a small Copy button under it, with its length for forms that have a limit: `112 words · 684 characters`.
- It copies that piece alone, as plain text: no `**` or `>`, an empty line between paragraphs, `- ` before every list item (numbered lists too), and a link's address in brackets after its text.
- On a computer the button shows when the mouse is over the quote; on a phone it is always there. Quotes in an open Markdown file have it too.
- **Copy** under the whole reply still takes everything, formatting marks included.

### Did you apply?

- Tap a job link in a reply and a small bar above the box asks **did you apply?** I applied, Later and Skip each type a line with the job and its link, without sending, so several go in one message. The cross drops the question.
- Open several and they queue up, newest first. They wait on that device for a day, or until you answer.
- Paste a job link on its own and two buttons offer to finish the message: **I applied to this** and **Did I apply to this?** If the project keeps a list of links, what it says is above them (see Project links).
- Links inside an open file don't ask. For a list of them, use Go through these.

### Go through these

- When the last reply or an open Markdown document has a table or list with 3 or more job links, **Go through these (12)** takes you through them in order. In a reply the button is under it; in a document it is at the top, next to Pick rows.
- One bar shows `3 of 12`, the job's name, and **Open**, **I applied**, **Skip**, **Closed** and **Later**. Open opens the posting in a new tab. Each answer goes straight to the next job, and nothing is sent.
- The arrow goes back one, so you can change an answer. The cross stops.
- Jobs the project's list calls Applied, Rejected or Closed are left out, and so are rows you already tagged. Those labels now show in open documents too (see Project links).
- At the end, or when you stop, it says how it went: `7 applied, 2 closed, 3 left`. **Send 9 marks** types one message with a line and the link for each job. You send it yourself.
- Your answers are the same tags as in Pick rows (I applied is **Done**), kept on that device if you close the app. To change one later, use Pick rows. Tap the button again to do the rest.

### Tool calls

Tap a step to see its command and output, its diff, or the error.

In Codex threads, a connector call (Notion, a calendar and so on) shows while it runs, says how far it is when the connector reports it, and turns red if it fails.

### Change summary

- Each turn ends with the files it changed and whether they reached GitHub: Pushed, Not pushed, or Local only. On a side branch it names it: **Pushed to new-menu**.
- **Side branches are saved too.** When an agent works on a new branch in one of your own projects, the hub commits it and puts the branch on GitHub after the turn. Main isn't touched. Night branches still wait for your review.
- If GitHub already has a different branch with that name, nothing is overwritten: the card says so, and your work stays saved on this machine.
- A project with no GitHub address is committed on this PC instead, and the card says **Saved on this PC, not on GitHub**. If that didn't work it says **Not committed**, with the reason.
- **Not pushed** gives the reason, with **Try again** and **Fix with an agent**.
- If the PC lost power or the hub crashed in the middle of a push, the card is brought up to date the next time the hub starts.

## Projects and files

### New projects

- Projects tab → **Start a project from a folder**. Pick a folder or make a new one, then **Start project here**.
- It sets up git, a private GitHub repo (untick it to stay local) and a code graph, then opens a new thread in it.

### What counts as a project

Any folder that is a git repo. Your home folder is never listed, but the repos inside it are. If you do want it listed, put its full path on a line of `~/.claude/hub/roots.txt`, or run `hub project ~`.

### Files

- The **Files** tab browses the machine's whole disk, read-only. Tap a file to open it: code, Markdown, CSV tables, images and PDFs. Anything else downloads.
- Secret-looking files need a **Reveal** tap.
- Each file has Download, Share, Copy path and Ask the agent.

### Find a file

The box at the top of the Files tab searches file names and folders in every project, on every machine shown, from 3 characters. It skips what git ignores.

### Starred files

**Star** keeps a file one tap away: at the top of the Files tab, and on its project's row.

### File paths in replies

A path in an agent's reply is a link that opens the file, at the line if it names one.

### Attachments

Up to ten files, 20 MB each. Pick, paste or drop them.

### Files from the agent

Reports, charts and changed files show as cards in the chat. A copy stays with the thread, so it still opens after the original moves. The limit is 50 MB.

### Windows files on WSL

Agents know where your Windows folders are and can read a USB stick.

## Learning

Menu → **Learning**. Each thing you're learning is a topic card: its name and emoji, where you stopped, the next step and a progress bar.

- **Continue** (or tap the card) starts a new thread in that topic's folder. Each session is a fresh thread; what carries over is the topic's folder and its graph.
- **Review N** quizzes you on that topic's flashcards. **Review N cards** at the top mixes every topic. Tap **Show answer**, then **Got it** or **Missed it**. A card you get waits 1, 3, 7, 14, 30, then 60 days; one you miss comes back tomorrow. On a keyboard: Space shows the answer, 1 is Missed it, 2 is Got it, U is Undo.
  - Tapped the wrong one? **Undo** in the notice brings the card back with its answer showing, as if you hadn't answered. On a keyboard, U keeps going back, one card at a time, through this round.
  - If an answer can't be saved (no signal), the notice says so and that card comes back at the end of the round.
- **Ask something** opens the new-thread form in that topic. **Notes** opens its folder in Files.
- **Learn something new**: type what you want to learn and press **Start**. It makes `~/learning/<name>` (a second topic with a like name, such as C# after C++, gets a number: `c-2`; git, a private GitHub repo, a graph) and opens a thread that asks what you already know and plans the steps.
- **Use that folder** makes a folder you already have a topic. Your files stay as they are, except that `CLAUDE.md` and `AGENTS.md` get one line at the top; the topic's files are added next to yours, and the graph keeps covering everything in the folder. Your whole home folder can't be a topic: pick one inside it.

A topic folder holds `path.md` (the steps, ticked as you go), `cards.md` (flashcards), `notes/`, `journal/` and `LEARNING.md` (how the agent teaches and what it updates after each session). Edit them by hand any time.

## Keeping it healthy

### Setup check

Each machine on the Machines screen shows **Setup OK** in green, or **N setup problems** in yellow that opens to each one with its fix, plus **Fix with an agent**.

One of the checks, **Skills**, looks through the skills installed on that machine (on WSL, the Windows side too) for known signs of the fake skills.sh skills that stole passwords in December 2026. If it finds one, it names the skill and its folder: don't use it, disconnect that machine from the internet, and read the page it links before deleting anything. "No known signs" is not a promise that a skill is harmless.

Another, **agent-browser**, tells you when the Chrome that agents use to open websites is older than the current one, and so lacks the newest security fixes. It shows both versions. To update it, run `agent-browser install` on that machine; the check never installs anything itself. On Windows and Mac, Google can announce a version some days before that command offers it, so there the warning can stay for a while after you update.

### Leftover code maps

`hub doctor` warns about code graphs that belong to no project and gives the command that removes them. The hub never removes them by itself.

### Updates

The hub restarts itself when its code changes, once nothing is running. Until then the app says "Hub update ready. It starts when the running turn finishes."

### What's new

After an update, the top of Threads lists what changed, in plain words. **Got it** hides it until the next one.

## Backup (WSL only)

Once a day the main hub packs its own data into the `HubBackup` folder of your Windows user's `%LOCALAPPDATA%`, and keeps the newest 7.

- **In it**: conversations, the hub's memory notes, the night list, deadlines and loose ends, shortcuts, the project list, and every project that has no GitHub address, with all its branches.
- **Not in it**: attachments (photos and files sent in conversations), night folders, keys and sign-ins, logs, graphs. From those projects: files that git ignores.
- **Projects without GitHub are saved first.** Right before packing, the hub commits what is new in each of them, by the same rules as after a turn, so notes you wrote by hand are in the backup too. Projects on GitHub are not touched.
  - When it can't (a file that looks like a secret, a half-done merge, a failing check), the older version is still packed. `hub backup` says "packed, but without its newest changes, because …" with the fix, and `hub doctor` keeps a warning until a later backup has them. Your phone doesn't buzz for it.
  - A project where a conversation is working at that moment is left alone. Its changes are saved when the turn ends and are in the next backup. This also holds when you run `hub backup` by hand, but the hub can't see a `claude` or `codex` you started yourself in a terminal.
- **A project over 50 MB is left out.** `hub backup` and `hub doctor` name it, and any project git can't read, with a fix. Once a project is on GitHub, the normal push takes over and it leaves the backup.
- **A deleted project** stays in the older backups for up to 7 days, and `hub doctor` says its folder is gone until the next rescan.
- **What it survives**: a broken or deleted WSL disk. It does **not** survive this PC's drive dying, because the backup is on that same drive.
- **By hand**: `hub backup` makes one now, `hub backup list` shows dates and sizes.
- **To restore**: `hub restore <date>` unpacks one into a new folder, `~/.claude/hub-restored-<date>`, checks it and prints the steps for swapping it in. It never touches live data. For each project it prints the commands that make a new folder from the backup.
- **After losing the WSL disk, restore soon.** A new hub with new conversations makes its own daily backups, and after 7 of them the old ones are gone.
- **When it fails**: it tries again every hour, and `hub doctor` warns once the newest is over 3 days old.
- Backups are never put in a repo or sent anywhere. Machines without WSL have none.

## Safety rails (deliberate)

- Only **your own repos** are committed and pushed, side branches included: those whose origin matches `HUB_PUSH_ONLY`. Lab, organization and third-party clones are pull-only. A listed project with no remote at all is committed too, never pushed.
- A repo is skipped and reported if a commit would include `.env*`, keys, `*.pem`, `credentials.json`, `auth.json` or `*.sqlite`.
- Never put on GitHub by itself: night branches, a new side branch of this public repo, and a branch this machine knows was deleted on GitHub.
- It never force-pushes. Real conflicts stop and are reported. A repo in the middle of a rebase or merge is left alone.
- This repo is public, so new files outside its known folders are held back from the automatic commit.
- Agents in threads with no project save your own files under `~/hub-files/<topic>`, not in this repo.

## Open-source alternatives (not installed)

- **[Happy](https://github.com/slopus/happy)** (MIT): iOS/Android/web client for Claude Code and Codex, end-to-end encrypted, with push notifications ([App Store](https://apps.apple.com/us/app/6748571505)).
  - `npm i -g happy-coder`, then run `happy` in this repo instead of `hub serve`.
  - Pick it if you want Codex on the phone too, or don't want to depend on claude.ai Remote Control.
- **ntfy** (Apache-2.0): plain push notifications from shell scripts. Already wired in as `HUB_NTFY_TOPIC`.

## For agents and developers

### The tests

`cd hub && npm test`, about 6 minutes. Run it after changing anything in `hub/public`. The two longest files are shared out over 8 processes, so the PC is busy while it runs.

### The multi-phase build prompt

What this setup was built from, for an agent on a fresh setup: [docs/hub-internals.md](docs/hub-internals.md).
