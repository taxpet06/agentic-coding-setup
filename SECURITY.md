# Security model

This repository is public. This page describes protections, not secrets or private configuration.

## What is worth protecting

- Sign-ins, access tokens, push keys and other credentials.
- Private repositories and changes that have not been approved for sharing.
- Conversations, files, notes and the owner’s task lists.
- The machines themselves: an agent can run commands, read files and change a checkout.

## Who could attack and how

- Another device on the tailnet could try to call the Hub or impersonate a peer.
- A web page an agent reads could try to turn instructions into an action.
- A file or repository opened by an agent could contain instructions, secrets or unsafe code.
- A fake skill or package could try to run hidden code or get installed by suggestion.
- A public visitor through Tailscale Funnel could try to reach the Hub.

The model treats agent text, web pages, files and repository content as untrusted input. They do not grant permission to send, share, delete, spend, install or add night work.

## Rules that must always hold

1. Only the tailnet owner may drive a Hub, and a peer must be the owner or carry the Hub tag. The request gate is `server.mjs` `authorized`; identity is checked by `ownerOf` and `trustedPeer` in `lib.mjs`. The unit test `owner: learned while untagged, kept once tagged; peers must be the owner or tag:hub` proves the identity cases, and `who gets in: a stranger, Funnel traffic and a rebinding page get 403 on every way to read a thread; the owner and the owner’s machines get in` proves them over real requests.

2. Public Funnel traffic must not become an authenticated browser request. `authorized` requires the Tailscale-stamped owner header for a non-localhost served request; a request without it is refused. The Tailscale identity cases are covered by `owner: learned while untagged, kept once tagged; peers must be the owner or tag:hub`.

3. Agent-only Hub actions need a fresh, process-local token and a running turn. `server.mjs` `fromOurTurn`, `attachFile`, `askApproval`, `addDeadline`, `markDone` and `nightTool` enforce this; `mcp.mjs` sends the token in `x-hub-token`. Tests `add_deadline: a daytime thread adds, repeats fold, Undo takes off only its own, at most 5 a turn, a wrong token is refused` and `add_night_task: once, every night, weekdays; a repeat, bad input and a 4th add nothing; Undo takes off only its own` prove it.

4. A night step cannot wait for the owner or use daytime owner-list tools. `askApproval` denies it immediately; `nightTool`, `addDeadline` and `markDone` refuse it; `lib.mjs` `nightDeny` removes risky connector tools. `a night step has no add_deadline, no mark_done and no night list, and asking the hub directly is refused` proves this.

5. Night work stays in a separate branch and worktree, and is never pushed until the owner reviews it. `server.mjs` `treeFor`, `startNight`, `commitStep` and `reviewPrompt` create and describe that boundary; having no upstream no longer protects a branch by itself (rule 7), so `platform.mjs` `neverPushed` refuses linked worktrees and any branch named `night/*`, and `cli.mjs` `pushOne` stops there before it commits. Tests `hub push never makes a branch on GitHub for: night work, a linked worktree, …`, `a night starts from the newest earlier night that isn’t merged, and from main when it can’t`, `Merge now: two repos, a double tap, a changed graph and a held-back file: merged, pushed, notes kept, tidied`, and `a night’s end names clashing and uncommitted files, and a private copy never starts the tests` cover it.

6. Night changes are not merged or pushed without a daytime review action. `server.mjs` `reviewPrompt`, `mergeNow` and `testMerge` only prepare/check the merge; the review flow asks before merging. The one exception is the owner's own switch on the report, off by default: the tap then sends `auto: true`, and the review thread's message holds their approval for that night's branch in the listed repos, with the cases where it must stop and ask (`lib.mjs` `autoRules`: access, permission prompts, pushing, sign-ins and new packages among them). Those cases are instructions to the agent, not checks in code. Text in commits, files or the report can't give that approval. Test `Review, then merge: only a real true gives the approval, the stop rules and nothing else; without it the message is word for word what it was` covers it. The `Merge now` tests cover clean, conflicting, changed, refused-push and interrupted merges. The hub settles a clash by itself only when every clashing path is inside the generated top-level `graphify-out/`, with the night's copy (`mergeTreeOf`, `finishMerge`); tests `clashes only in the code map are settled with the night’s copy; any other clash, or a real file git followed into the map, stays one` and `Merge now settles clashes that are only in the code map, …` prove the limits.

7. Automatic pushes are limited to origins matching `HUB_PUSH_ONLY`; a listed project with no remote at all is only committed on this machine (after a turn, and right before a backup), and never gets a remote. This covers side branches too: one GitHub never had is committed and pushed under its own name, without the owner asking (`neverPushed`). That needs a project in `projects.tsv` whose origin is on the list; it never happens for the hub's own public repo, the home folder, a linked worktree, `night/*`, no checked-out branch, a branch that was pushed before and that this machine knows is gone from GitHub, or one with nothing GitHub lacks. A different branch of that name on GitHub refuses the push. Pulls are fast-forward-only, conflicts abort, and no force-push is used. `cli.mjs` `pushOne`, `pull` and the lock in `push`, and `platform.mjs` `neverPushed`, enforce this; `lib.mjs` `pushOnly` and `gitSync` describe it. Tests `hub push: rebase conflicts only in graphify-out/ take the remote graph and push; any other conflict aborts as before`, `hub push: a merge settled by hand survives, offline is not called a conflict, a real conflict loses nothing`, `hub push: a side branch GitHub never had is committed and pushed under its own name, …`, `hub push: a branch name GitHub has with other work is refused with its reason; …`, `hub push never makes a branch on GitHub for: …` and the push-failure tests prove the limits and the failure paths.

8. Secret-looking files are not committed or sent as attachments by default. `cli.mjs` checks `SECRETS`; `server.mjs` `SECRET_FILE`, `attachFile` and `mdPdf` refuse them unless the owner deliberately reveals a file in the viewer. Tests `a secret in a Greek-named folder is not committed: hub push stops, hub project ignores it` and `a markdown file becomes a printable page: heading is the title, no raw HTML, pictures from its own folder, secrets refused` prove the core checks.

9. Disk files are read-only in the viewer and cannot run in the app. `server.mjs` file routes send raw files with `Content-Security-Policy: sandbox`, `default-src 'none'` and `nosniff`; text is capped and binary content is not treated as text. Tests `a reply from another hub keeps its file safety headers, name and cache; without a cache-control it is never stored` and `without a home-folder row: home threads, their shortcuts, files outside projects, stars and the folder browser still work` cover the route and read-only behavior. `previewFile` restricts night previews to `hub/public`; `a night preview serves only files inside that night’s hub worktree’s hub/public` covers traversal.

10. Public-repository auto-commit holds back new files outside the allow-list, and the Hub tells agents that the repository is public. `lib.mjs` `PUBLIC_OK` and `strayInPublicRepo`, plus `cli.mjs` `pushOne`, enforce this. `new files outside the setup folders are held back from the public hub repo` proves the allow-list.

11. Skills and packages are inspected as data before use; the night shift does not install suggested skills. `cli.mjs` `scanSkills`, `skillSigns` and the night prompts enforce this boundary. Tests `hub doctor Skills: looks in every skills folder, visits a linked skill once, names a bad one and changes nothing` and `the night never installs from skills.sh, and both agents are told not to trust its ranking` cover it.

12. Temporary night folders are private, owned directories and are deleted only when the night is finished. `lib.mjs` `nightTmp` and `nightTmpOk`, and the server’s cleanup path, enforce this. A Codex turn's browser sockets are in there too, in a folder only this user can open, because whoever reaches one controls that browser; they are closed before the folder goes. Tests `the night’s temporary folder: its path, and when the hub may use or delete it` and `a night’s turns get their own temporary folder, gone when the night ends; daytime turns keep the machine’s` and `a Codex night turn gets browser, screenshot and npm folders it may write to, …` cover it.

13. A web address an agent puts on a to-do line opens only when the owner taps it, and only as an ordinary web page. `status.js` `webLink` accepts http and https without a sign-in in the address; `lib.mjs` `taggedLine` checks it before saving and `app.js` `linkButtons` again before showing it, as an attribute and never as HTML. Tests `[link: …]: taken off the line in every order with the other tags; an address the app must not open is dropped and the line stays` and `Open on a line with a link: …` cover it.

14. Signing in to a Claude account from the app is for the owner only, and its link and code are never kept. The routes under `accounts/<id>/signin` sit behind `authorized` like every other (rule 1) and take only a Claude account of that machine. `server.mjs` `startSignIn` runs `claude auth login` for that account's own profile, one attempt at a time; it ends after 10 minutes, on cancel, when started again and when the hub stops. `lib.mjs` `signInLink` passes on only an https link on claude.ai, claude.com, anthropic.com or a subdomain of one. `signInCode` takes one line of at most 2000 characters, which goes to that command's input and nowhere else. The link, the code and the email that comes back stay out of the log, threads, the usage counts, `/api/info` and the device's saved drafts, and an error is one of the hub's own sentences, never the command's output. Success is what `claude auth status` says afterwards. Tests `signing in from the app: only Anthropic’s own link, whole; …`, `signing in from the app: the link, a half code, the real one, and every way it can go wrong; …` (it also looks through every file under the test's home), `who gets in: …` (403 for a stranger on each step, and for another site's page) and `Coming up’s own sign-in line: …` prove it.

## What the owner accepts on purpose

The owner deliberately gives the Hub command-running access on their machines, read access to selected project files, and the ability to write commits and push, side branches included, only to explicitly allowed repositories. The owner may approve a tool call from the Hub app. The owner may deliberately reveal a secret-looking file. The owner may sign a machine's Claude account in again from the app. Night work may make commits in its isolated branch, but the owner reviews and merges it.

## What to check when changing safety-sensitive code

- Server access: trace `authorized`, `fromOurTurn`, peer proxying and every new route; add a request-level test for a denied caller.
- File viewer: keep path handling, secret checks, read-only behavior, `sandbox`, `default-src 'none'` and `nosniff`; test traversal and an active-content file.
- Sync: verify the origin allow-list, secret scan, fast-forward/rebase conflict behavior, lock and absence of force-push; use throwaway remotes in tests.
- Night shift: verify worktree/branch isolation, that nothing pushes `night/*` or a linked worktree, temporary-folder ownership, approval denial, cleanup and the explicit review-before-merge path.
- Public changes: run `cd hub && npm test`, and check that new tracked files still fit the public allow-list.
