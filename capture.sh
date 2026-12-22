#!/usr/bin/env bash
# Inverse of bootstrap.sh: copy the live setup on this machine into the repo, ready to commit.
set -euo pipefail
R="$(cd "$(dirname "$0")" && pwd)"
case "$(uname -s)" in MINGW*|MSYS*|CYGWIN*) WIN=1 ;; *) WIN= ;; esac
cp ~/.claude/CLAUDE.md ~/.claude/settings.json "$R/claude/"
if [ -z "$WIN" ]; then
  # gsd-* come from the installer; design-taste-frontend is cloned by bootstrap.sh (a real folder until it has run);
  # /.trash is where Claude itself puts replaced skills
  sync_dir() { rsync -a --delete --exclude='gsd-*' --exclude=synced --exclude=/design-taste-frontend --exclude=/.trash "$1/" "$2/"; }
  mirror() { rsync -a --delete "$1/" "$2/"; }
else
  # Windows (Git Bash has no rsync): the live skills are copies of what the repo keeps as links, checked out here as
  # small text files. Leave those alone, so a commit never swaps a link for a folder or deletes it.
  LINKS=$(git -C "$R" ls-files -s | awk '$1==120000{print $4}')
  keep() { case ${1##*/} in gsd-*|synced|.trash) return 0 ;; esac; grep -qxF "${1#$R/}" <<<"$LINKS"; }
  # shortcut: gsd-*/synced are skipped at the top level only (rsync skips them at any depth); fine for skill folders
  sync_dir() {
    local e
    for e in "$2"/* "$2"/.[!.]*; do [ -e "$e" ] && ! keep "$e" && rm -rf "$e"; done
    for e in "$1"/* "$1"/.[!.]*; do [ -e "$e" ] && ! keep "$2/${e##*/}" && cp -a "$e" "$2/"; done
    return 0
  }
  mirror() { sync_dir "$@"; }
fi
sync_dir ~/.claude/skills "$R/claude/skills"
sync_dir ~/.agents/skills "$R/agents-skills"
cp ~/.codex/AGENTS.md ~/.codex/config.toml ~/.codex/hooks.json "$R/codex/"
mirror ~/.codex/rules "$R/codex/rules"
sync_dir ~/.codex/skills "$R/codex/skills"   # GSD installs its Codex skills here too
echo "captured. review with: git -C $R status && git -C $R diff --stat"
