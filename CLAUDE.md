# agentic-coding-setup

Before changing `hub/server.mjs`, `hub/mcp.mjs`, `hub/approve.mjs`, the sync or the file viewer, read `SECURITY.md`.

Public repo holding this user's Claude Code + Codex setup. If the user says "set everything up" (or similar):

1. Read `README.md` and `mcp.md`.
2. Run `./bootstrap.sh`, read its output, and fix anything it flagged (missing node/pipx, etc.), then re-run until clean. Then run `hub doctor` and fix each WARN/FAIL with the fix it prints.
3. Walk the user through the manual logins it lists. Never ask them to paste tokens into files in this repo.
4. Verify: `claude plugin list`, `claude mcp list`, `ls ~/.claude/skills | head`, `ls ~/.codex`.

To save a new skill/plugin/setting from this machine: `./capture.sh`, review `git diff --stat`, commit, push.
Never commit credentials: `.credentials.json`, `.claude.json`, `auth.json`, `history.jsonl`, `projects/`, `sessions/`, `*.sqlite`.

## Hub mode (this repo is the phone entry point; see HUB.md)
`HUB.md` is the user guide. `docs/hub-internals.md` says how each feature works inside: read it by section (`grep -n '^## ' docs/hub-internals.md`), only when changing that feature. After a change, what the owner sees or does goes in `HUB.md`, everything else under the same heading in the internals file.

When the user names a project ("do X for battlefield"):
1. `hub find battlefield` → name, path, graph. Several hits: pick the top-level repo unless the request names a sub-repo; ask only if truly ambiguous. No hit: `hub scan`, then retry.
2. Work in that path with absolute paths (`$HOME` is an additional directory here). Load that repo's own `CLAUDE.md` first.
3. Before grepping, ask its graph (when graph is not `-`). Where is X defined / who calls X / what imports this file / which tests cover X: `graphify def|callers|callees|importers|tests <name> --graph <graph>` (file:line answers).
   Open questions: `graphify query "<question>" --graph <graph>`. If a quick command is unknown (older graphify), fall back to `graphify query`.
4. Don't git pull/commit/push by hand: hooks pull every repo at session start and commit+push touched repos (yours only) after every turn. Sync problems show up at session start; fix those first.
5. Asked about a Hub thread: its full record is `~/.claude/hub/threads/<id>.json` on its machine, and its uploads/attachments are under `~/.claude/hub/uploads/<id>/`.
6. After changing anything in `hub/public`, run `cd hub && npm test` before ending the turn (the hub restarts onto new code by itself; `smoke.test.mjs` opens the real app in every theme at phone and desktop size and fails on a blank or broken screen).
