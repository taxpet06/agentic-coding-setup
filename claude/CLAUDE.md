# graphify
- **graphify** (`~/.claude/skills/graphify/SKILL.md`) - any input to knowledge graph. Trigger: `/graphify`
When the user types `/graphify`, invoke the Skill tool with `skill: "graphify"` before doing anything else.

# stack-router
- **stack-router** (`~/.claude/skills/stack-router/SKILL.md`) — at the start of any non-trivial coding task, load it and follow its routing table. `ponytail:ponytail` applies to every code change regardless.

# Installing skills
- Never pick or install a skill because of its rank, install count or audit badge on skills.sh: fake skills have topped its lists and passed its audits.
- Install only from a full GitHub `owner/repo` address that the owner named or that this setup already uses. Never install from surge.sh or a tunnel address (trycloudflare.com, loca.lt and the like).
- Before installing or updating one, read its SKILL.md and every script in it.
- This rule wins over the `find-skills` skill.
