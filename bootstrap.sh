#!/usr/bin/env bash
# Idempotent: install this repo's Claude/Codex setup into $HOME and update everything.
# Safe to re-run after every `git pull`. Linux, macOS, and Windows (run it in Git Bash, which Claude Code needs anyway).
set -uo pipefail
R="$(cd "$(dirname "$0")" && pwd)"
step() { printf '\n==> %s\n' "$*"; }
have() { command -v "$1" >/dev/null 2>&1; }
# a step the setup can't do without: the rest still runs, the last line names it, and the exit code is 1 (the hub shows 'Setup update failed')
FAILED=; fail() { echo "  FAILED: $1"; FAILED="${FAILED:+$FAILED, }$1"; }
case "$(uname -s)" in MINGW*|MSYS*|CYGWIN*) WIN=1 ;; *) WIN= ;; esac
if [ -n "$WIN" ]; then   # Windows checkout, before anything else (clone with: git clone -c core.symlinks=false -c core.longpaths=true <url>)
  git -C "$R" config core.longpaths true; git -C "$R" config core.symlinks false
  echo "git: long paths on for this repo (Windows' 260-character limit stopped the checkout); skill links check out as small text files"
  # put back what a failed first checkout left out (path too long, or 'Function not implemented' on a link)
  miss=$(git -C "$R" -c core.quotePath=false ls-tree -r --name-only HEAD | while IFS= read -r f; do [ -e "$R/$f" ] || [ -L "$R/$f" ] || echo "$f"; done)
  [ -n "$miss" ] && { echo "git: restoring $(wc -l <<<"$miss") files the checkout left out"; xargs -d '\n' git -C "$R" restore --source=HEAD --staged --worktree -- <<<"$miss"; }
  LINKS=$(git -C "$R" ls-files -s | awk '$1==120000{print $4}')   # the repo's skill links: placeholders here, never copied in as skills
fi
ps() { powershell.exe -NoProfile -ExecutionPolicy Bypass -Command "$*"; }
export PATH="$HOME/.local/bin:$HOME/.n/bin:$HOME/.local/node/bin:$PATH"
[ -n "$WIN" ] && export PATH="$PATH:$APPDATA/npm:/c/Program Files/nodejs:/c/Program Files/Tailscale"
mkdir -p ~/.local/bin
# a command in ~/.local/bin that runs a Node script from this repo: bash launcher, plus a .cmd one on Windows
launcher() {   # $1 = name, $2 = script (relative to the repo), $3 = optional fixed first argument
  local n=$1 js=$2 a=${3:-}
  printf '#!/usr/bin/env bash\nexec node "%s/%s" %s"$@"\n' "$R" "$js" "${a:+$a }" > ~/.local/bin/$n && chmod +x ~/.local/bin/$n
  [ -n "$WIN" ] && printf '@node "%s\\%s" %s%%*\r\n' "$(cygpath -w "$R")" "${js//\//\\}" "${a:+$a }" > ~/.local/bin/$n.cmd
  return 0
}

step "prerequisites"
if ! have node; then
  if [ -n "$WIN" ]; then winget install -e --id OpenJS.NodeJS.LTS --silent --accept-package-agreements --accept-source-agreements
  else   # user-space install, no sudo needed
    arch=$(uname -m | sed 's/x86_64/x64/; s/aarch64/arm64/'); os=$(uname -s | tr A-Z a-z)
    v=$(curl -fsSL https://nodejs.org/dist/latest-v22.x/SHASUMS256.txt | grep -o "node-v[0-9.]*-$os-$arch.tar.xz" | head -1)
    mkdir -p ~/.local/node && curl -fsSL "https://nodejs.org/dist/latest-v22.x/$v" | tar -xJ -C ~/.local/node --strip-components=1
    for b in node npm npx; do ln -sfn ~/.local/node/bin/$b ~/.local/bin/$b; done
  fi
fi
have node || { echo "MISSING node: install Node.js 22+ and re-run"; exit 1; }
have git  || echo "MISSING git"
if [ -n "$WIN" ]; then
  have claude || ps "irm https://claude.ai/install.ps1 | iex"
  have uv || ps "irm https://astral.sh/uv/install.ps1 | iex"
else
  have claude || { curl -fsSL https://claude.ai/install.sh | bash; }
  have uv || curl -LsSf https://astral.sh/uv/install.sh | sh
fi
have npm && { have codex || npm i -g @openai/codex; npm i -g defuddle vercel; }
[ -z "$WIN" ] && for b in codex defuddle vercel; do [ -x "$(npm prefix -g 2>/dev/null)/bin/$b" ] && ln -sfn "$(npm prefix -g)/bin/$b" ~/.local/bin/$b; done   # (Windows: npm's global dir is already on PATH)
have uv && uv tool install --upgrade 'graphifyy[pdf]' >/dev/null 2>&1 || true   # [pdf] = pypdf, needed to extract PDF text; --upgrade: plain install skips an older copy

step "claude shared config -> ~/.claude (existing files backed up once)"
mkdir -p ~/.claude/skills ~/.local/bin ~/.agents/skills
for f in CLAUDE.md settings.json; do
  [ -f ~/.claude/$f ] && ! cmp -s "$R/claude/$f" ~/.claude/$f && cp -n ~/.claude/$f ~/.claude/$f.pre-setup
  [ $f = CLAUDE.md ] || cp "$R/claude/$f" ~/.claude/$f
done
put_rules() {   # $1 = the repo's instructions, $2 = the live file: the repo's version, then the lines added on this machine. $2.setup = what the last run put there, so a line the repo dropped goes
  local own=
  [ -f "$2" ] && own=$(grep -vFxf <(cat "$1" "$2.setup" 2>/dev/null | grep .) "$2" | cat -s) && own=${own#$'\n'}
  case $own in ''|'#'*) ;; *) own="# Added on this machine"$'\n'"$own" ;; esac   # else they would read as part of the repo's last section
  { cat "$1"; [ -z "$own" ] || printf '\n%s\n' "$own"; } > "$2"
  cp "$1" "$2.setup"
}
put_rules "$R/claude/CLAUDE.md" ~/.claude/CLAUDE.md
# hooks hardcode the source machine's node path and home; point them at this machine's
sed -i "s#/home/petros/#$HOME/#g; s#/usr/bin/node#$(command -v node)#g" ~/.claude/settings.json   # home first + trailing slash, so a $HOME like /home/petros_x is not rewritten twice
mkdir -p ~/.claude/hooks
copy_tree() {   # cp -a $1/. $2/ without a top-level .trash (Claude's own bin for replaced skills); on Windows also skip the link placeholders (the real skills are copied below)
  [ -z "$WIN" ] && { find "$1" -mindepth 1 -maxdepth 1 ! -name .trash -exec cp -a {} "$2/" \;; return; }
  local e; for e in "$1"/* "$1"/.[!.]*; do [ -e "$e" ] && [ "${e##*/}" != .trash ] && ! grep -qxF "${e#$R/}" <<<"$LINKS" && cp -a "$e" "$2/"; done; return 0
}
copy_tree "$R/claude/skills" ~/.claude/skills
copy_tree "$R/agents-skills" ~/.agents/skills
# the repo's graphify skill copy can lag the tool just upgraded above; refresh it to match (./capture.sh then saves the new copy)
have graphify && [ "$(graphify --version 2>/dev/null | awk '{print $2}')" != "$(cat ~/.claude/skills/graphify/.graphify_version 2>/dev/null)" ] && { graphify install >/dev/null 2>&1 || echo "WARN graphify install failed: run it by hand"; }
rm -f ~/.local/bin/claude-profile   # the old bash wrapper
for p in personal school; do rm -f ~/.local/bin/claude-$p; launcher claude-$p hub/claude-profile.mjs $p; done

step "cloned skill packs: clone/pull, link each skills/<name> into ~/.agents/skills (Codex) and ~/.claude/skills (Claude)"
skill_pack() {   # $1 = github owner/repo, $2 = dir under ~/.agents
  local A=~/.agents/$2
  [ -d $A/.git ] && git -C $A pull -q || git clone -q --depth 1 https://github.com/$1.git $A
  for d in $A/skills/*/; do n=$(basename "$d")
    if [ -n "$WIN" ]; then   # Git Bash can't make real symlinks without Developer Mode: fresh copies each run
      for t in ~/.agents/skills/$n ~/.claude/skills/$n; do rm -rf "$t"; cp -r "${d%/}" "$t"; done
    else ln -sfn "${d%/}" ~/.agents/skills/$n; ln -sfn ../../.agents/skills/$n ~/.claude/skills/$n; fi
  done
}
skill_pack artemnovitckii/claude-animation-skills claude-animation-skills   # /graph, /map-route, /stick-figure ...
skill_pack Jeffallan/claude-skills fullstack-dev-skills                      # 67 language/framework experts
pinned_skill() {   # $1 = github owner/repo, $2 = dir under ~/.agents, $3 = full commit sha, $4 = skill folder in that repo, $5 = skill name
  local A=~/.agents/$2 n=$5
  [ -d $A/.git ] || git init -q $A
  git -C $A cat-file -e "$3^{commit}" 2>/dev/null || git -C $A fetch -q --depth 1 https://github.com/$1.git "$3"
  git -C $A -c advice.detachedHead=false checkout -q --force "$3" || { echo "WARN $n: couldn't check out $1 at $3"; return 0; }
  for t in ~/.agents/skills/$n ~/.claude/skills/$n; do [ -L "$t" ] || rm -rf "$t"; done   # a copied folder from before it was cloned
  if [ -n "$WIN" ]; then for t in ~/.agents/skills/$n ~/.claude/skills/$n; do rm -rf "$t"; cp -r "$A/$4" "$t"; done
  else ln -sfn "$A/$4" ~/.agents/skills/$n; ln -sfn ../../.agents/skills/$n ~/.claude/skills/$n; fi
}
TASTE_SKILL=8c8be5a24a8a75e803079bdc9424bafc6dd89e0b   # taste-skill 2.6.0+ (Dec 17); pinned so a hijacked release can't auto-run; the night upkeep step bumps it after reading the changelog
pinned_skill Leonxlnx/taste-skill taste-skill "$TASTE_SKILL" skills/taste-skill design-taste-frontend   # /design-taste-frontend, ~120 MB with its sample photos
# Windows: claude/skills/<n> are links to ../../.agents/skills/<n>; copy that folder in their place
[ -n "$WIN" ] && for l in $LINKS; do case $l in claude/skills/*) n=${l##*/}
  [ -d ~/.agents/skills/$n ] && { rm -rf ~/.claude/skills/$n; cp -r ~/.agents/skills/$n ~/.claude/skills/$n; } ;; esac; done
A=~/.agents/claude-animation-skills
# ponytail: needs ffmpeg + python3; --voice pulls ~1 GB of models (stick-figure / zach-d-films only), skipped if already there
have ffmpeg && bash $A/kit/setup.sh --voice 2>&1 | tail -3 || echo "  MISSING ffmpeg: sudo apt install ffmpeg, then: bash $A/kit/setup.sh --voice"

step "plugins + marketplaces"
claude plugin marketplace add DietrichGebert/ponytail 2>&1 | tail -1
claude plugin marketplace update 2>&1 | tail -1
claude plugin install ponytail@ponytail 2>&1 | tail -1
claude plugin update ponytail@ponytail 2>&1 | tail -1

step "GSD (skills, agents, hooks for Claude + Codex)"
GSD_PKG=@opengsd/gsd-core@1.25.0   # pinned (was get-shit-done-cc@latest, archived) so a hijacked release can't auto-run; the night upkeep step bumps it after reading the changelog
# first take out settings that older runs of this script added twice: GSD stops on a doubled file
node "$R/codex/config-merge.mjs" repair ~/.codex/config.toml
{ have npx && npx -y --package="$GSD_PKG" -- gsd-core --claude --codex --global; } || fail GSD

step "MCP servers (user scope; claude-personal/school copy these on launch)"
claude mcp get dali-os >/dev/null 2>&1 || claude mcp add --scope user --transport http dali-os https://os.dali.dartmouth.edu/mcp
AIRTABLE_MCP=airtable-mcp-server@2.0.0   # pinned so a hijacked release can't auto-run; the night upkeep step bumps it after reading the changelog
have npx && { grep -qF "$AIRTABLE_MCP" <<<"$(claude mcp get airtable 2>/dev/null)" || { claude mcp remove --scope user airtable >/dev/null 2>&1; claude mcp add --scope user airtable -- npx -y "$AIRTABLE_MCP"; }; }   # needs AIRTABLE_API_KEY exported in ~/.bashrc
echo "see mcp.md for the OAuth logins and the linkedin MCP"

step "codex"
mkdir -p ~/.codex/rules ~/.codex/skills
cp -a "$R/codex/hooks.json" ~/.codex/
put_rules "$R/codex/AGENTS.md" ~/.codex/AGENTS.md
cp -a "$R/codex/rules/." ~/.codex/rules/; cp -a "$R/codex/skills/." ~/.codex/skills/
# GSD generates config.toml; add only the portable settings that aren't in it yet (full desktop config: codex/config.toml)
if ! node "$R/codex/config-merge.mjs" append ~/.codex/config.toml; then fail "Codex settings"
elif have codex && grep -q '^Error loading configuration' <<<"$(codex login status 2>&1)"; then   # not its text: it can quote a value from the file
  echo "  Codex can't read ~/.codex/config.toml; hub doctor shows the line"; fail "Codex settings"
fi
sed -i 's#/home/petros/#'"$HOME"'/#g' ~/.codex/hooks.json

step "project hub (see HUB.md): index repos, let hub sessions work anywhere under \$HOME"
rm -f ~/.local/bin/hub; launcher hub hub/cli.mjs
{ have npm && (cd "$R/hub" && npm ci --omit=dev --no-fund --no-audit 2>&1 | tail -1); } || fail "hub npm ci"   # Hub app agent deps (web-push)
# restart a running agent on the pulled code
# (not when the hub runs this itself, HUB_BOOTSTRAP=1: that would kill this script; the hub restarts onto new code on its own)
[ -z "${HUB_BOOTSTRAP:-}" ] && { systemctl --user is-active -q hub-agent 2>/dev/null || [ -f ~/.claude/hub/agent.pid ]; } && ~/.local/bin/hub app >/dev/null
# run by hand and nothing failed: the hub takes this setup as applied (it re-reads a missing setup.json as "applied now"), clearing a failed or Windows line
[ -z "${HUB_BOOTSTRAP:-}$FAILED" ] && rm -f ~/.claude/hub/setup.json
[ -z "$WIN" ] && ! have tmux && echo "  optional: tmux makes 'hub serve' attachable (sudo apt install tmux)"
# gitignored, machine-specific: phone sessions started in this repo may touch any repo in \$HOME
H=$HOME; [ -n "$WIN" ] && H=$(cygpath -m "$HOME")
mkdir -p "$R/.claude"; [ -f "$R/.claude/settings.local.json" ] || printf '{"permissions":{"additionalDirectories":["%s"]}}\n' "$H" > "$R/.claude/settings.local.json"
~/.local/bin/hub scan

step "tailscale (install or update; needs sudo)"
if [ -n "$WIN" ]; then
  have tailscale || winget install -e --id Tailscale.Tailscale --silent --accept-package-agreements --accept-source-agreements
  echo "  Windows: sign in from the Tailscale tray icon, then run: hub app   (and hub serve for Remote Control)"
else
install -m755 "$R/bin/tailscale_install" "$R/bin/tailscale_up" ~/.local/bin/
if [ -t 0 ] || sudo -n true 2>/dev/null; then
  ~/.local/bin/tailscale_install || echo "  TAILSCALE INSTALL FAILED (see above)"
else
  echo "  no terminal for sudo: skipped. tailscale_up installs it on first run."
fi
fi

step "manual logins still needed (tokens are never in this repo)"
for c in "gh auth status" "claude auth status" "codex login status"; do $c >/dev/null 2>&1 || echo "  run: ${c%% status}"; done
tailscale status >/dev/null 2>&1 || { [ -n "$WIN" ] && echo "  sign in to Tailscale (tray icon)" || echo "  run: tailscale_up   (joins the tailnet with SSH enabled)"; }
echo "  claude-personal / claude-school: log in once each (/login)"
echo "  claude.ai connectors (Gmail, Drive, Notion, Higgsfield...) follow your claude.ai account automatically"
[ -z "$FAILED" ] || { printf '\nFAILED: %s\n' "$FAILED"; exit 1; }
