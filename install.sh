#!/usr/bin/env bash
# claude-kit installer: status line, mods and skills for Claude Code.
# Safe to run again: it updates what is already installed.
#
#   ./install.sh               install or update everything
#   ./install.sh --no-statusline   without the status line
#   ./install.sh --no-mods         without the mods
#   ./install.sh --no-skills       without the skills from skills/
set -euo pipefail

KIT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd -P)"
CLAUDE_DIR="${CLAUDE_CONFIG_DIR:-$HOME/.claude}"
SETTINGS="$CLAUDE_DIR/settings.json"
CONFIG="$CLAUDE_DIR/claude-kit.json"
INSTALLED_LIST="$CLAUDE_DIR/claude-kit-installed.txt"
MARKETPLACE="gr-kit"
MODS_DIR="$CLAUDE_DIR/claude-kit/plugins"
MIN_VERSION="2.1.287"

DO_STATUS=1; DO_GUARD=1; DO_SKILLS=1
for arg in "$@"; do
  case "$arg" in
    --no-statusline) DO_STATUS=0 ;;
    --no-mods|--no-guard) DO_GUARD=0 ;;
    --no-skills) DO_SKILLS=0 ;;
    -h|--help) sed -n '2,8p' "$0"; exit 0 ;;
    *) echo "unknown option: $arg" >&2; exit 2 ;;
  esac
done

say()  { printf '\033[36m▸\033[0m %s\n' "$*"; }
ok()   { printf '\033[32m✔\033[0m %s\n' "$*"; }
warn() { printf '\033[33m!\033[0m %s\n' "$*"; }
die()  { printf '\033[31m✘\033[0m %s\n' "$*" >&2; exit 1; }

command -v jq >/dev/null 2>&1 || die "jq not found. macOS: brew install jq"
command -v claude >/dev/null 2>&1 || die "claude not found. Install Claude Code first."

# version_ge A B: true when A >= B (x.y.z)
version_ge() {
  awk -v a="$1" -v b="$2" 'BEGIN {
    split(a, x, "."); split(b, y, ".");
    for (i = 1; i <= 3; i++) { if (x[i] + 0 > y[i] + 0) exit 0; if (x[i] + 0 < y[i] + 0) exit 1 }
    exit 0 }'
}
VERSION=$(claude --version 2>/dev/null | awk '{print $1}' || true)
if ! version_ge "${VERSION:-0.0.0}" "$MIN_VERSION"; then
  warn "Claude Code $VERSION is older than $MIN_VERSION: mods will not load. Run: claude update"
fi

mkdir -p "$CLAUDE_DIR"

# ---- shared config ----------------------------------------------------------
if [ ! -f "$CONFIG" ]; then
  cp "$KIT_DIR/config.example.json" "$CONFIG"
  ok "config created: $CONFIG (edit protected branches and MCP servers for this machine)"
else
  ok "config kept: $CONFIG"
fi

# ---- status line ------------------------------------------------------------
if [ $DO_STATUS -eq 1 ]; then
  STAMP=$(date +%Y%m%d-%H%M%S)
  SCRIPT="$KIT_DIR/statusline/statusline.sh"
  LINK="$CLAUDE_DIR/statusline.sh"
  chmod +x "$SCRIPT"
  [ -s "$SETTINGS" ] || echo '{}' > "$SETTINGS"
  jq -e 'type == "object"' "$SETTINGS" >/dev/null 2>&1 || die "$SETTINGS is not a JSON object; fix it and run again"
  if [ "$(readlink "$LINK" 2>/dev/null || true)" != "$SCRIPT" ]; then
    if [ -e "$LINK" ] || [ -L "$LINK" ]; then
      mv "$LINK" "$LINK.bak.$STAMP"
      warn "moved your existing $LINK to $LINK.bak.$STAMP"
    fi
    ln -s "$SCRIPT" "$LINK"
  fi
  CURRENT=$(jq -r '.statusLine.command // ""' "$SETTINGS")
  # shellcheck disable=SC2088  # compares the literal string stored in settings.json
  if [ "$CLAUDE_DIR" = "$HOME/.claude" ]; then STATUS_CMD="~/.claude/statusline.sh"; else STATUS_CMD="'$LINK'"; fi
  if [ "$CURRENT" != "$STATUS_CMD" ]; then
    BACKUP="$SETTINGS.bak.$STAMP"
    cp "$SETTINGS" "$BACKUP"
    if [ -n "$CURRENT" ]; then warn "replacing existing statusLine ($CURRENT); backup: $BACKUP"; fi
    TMP=$(mktemp)
    jq --arg cmd "$STATUS_CMD" '.statusLine = {"type": "command", "command": $cmd, "padding": 0, "refreshInterval": 30}' \
      "$SETTINGS" > "$TMP"
    # cat, not mv: a symlinked settings.json must stay a symlink
    cat "$TMP" > "$SETTINGS"
    rm -f "$TMP"
  fi
  ok "status line: $LINK → $KIT_DIR/statusline/statusline.sh"
fi

if [ $DO_SKILLS -eq 1 ]; then
  SKILLS_DIR="$CLAUDE_DIR/skills"
  mkdir -p "$SKILLS_DIR"
  for dir in "$KIT_DIR"/skills/*/; do
    [ -f "$dir/SKILL.md" ] || continue
    name=$(basename "$dir")
    target="$KIT_DIR/skills/$name"
    link="$SKILLS_DIR/$name"
    if [ -L "$link" ] && [ "$(cd "$link" 2>/dev/null && pwd -P)" = "$target" ]; then
      ok "skill /$name: up to date"
    elif [ -e "$link" ] || [ -L "$link" ]; then
      warn "skill /$name skipped: $link already exists and is not a link to this repo; remove it and run again to use the kit's copy"
    else
      ln -s "$target" "$link"
      ok "skill /$name: $link → $target"
    fi
  done
fi

# ---- mods -----------------------------------------------------------
if [ $DO_GUARD -eq 1 ]; then
  command -v rsync >/dev/null 2>&1 || die "rsync not found"
  git -C "$KIT_DIR" rev-parse -q --verify HEAD >/dev/null || die "$KIT_DIR has no commits; mods are installed from committed code"
  if [ -n "$(git -C "$KIT_DIR" status --porcelain -- plugins)" ]; then
    warn "plugins/ has uncommitted changes; they are not installed until you commit them"
  fi
  git -C "$KIT_DIR" cat-file -e HEAD:plugins 2>/dev/null || die "the last commit in $KIT_DIR has no plugins/ folder"
  STAGE=$(mktemp -d)
  trap 'rm -rf "$STAGE"' EXIT
  git -C "$KIT_DIR" archive HEAD plugins | tar -x -C "$STAGE"
  SHA=$(git -C "$KIT_DIR" rev-parse --short HEAD)

  if claude plugin marketplace list --json 2>/dev/null | jq -e --arg m "$MARKETPLACE" 'any(.[]; .name == $m)' >/dev/null 2>&1; then
    say "moving the mods off the $MARKETPLACE marketplace"
    INSTALLED=$(claude plugin list --json 2>/dev/null) || die "claude plugin list failed; run it by hand to see why, then run the installer again"
    if [ -f "$INSTALLED_LIST" ]; then
      GONE=""
      while IFS= read -r name; do
        [ -n "$name" ] && [ -d "$STAGE/plugins/$name" ] || continue
        printf '%s' "$INSTALLED" | jq -e --arg id "$name@$MARKETPLACE" 'any(.[]; .id == $id and .enabled != false)' >/dev/null 2>&1 || GONE="$GONE $name"
      done < "$INSTALLED_LIST"
      if [ -n "$GONE" ]; then
        TMP=$(mktemp)
        jq --arg gone "$GONE" '.disabledMods = (((.disabledMods // []) + ($gone | split(" ") | map(select(. != "")))) | unique)' "$CONFIG" > "$TMP"
        cat "$TMP" > "$CONFIG"
        rm -f "$TMP"
        warn "kept off, as you had uninstalled or disabled them:$GONE (listed in disabledMods in $CONFIG)"
      fi
    fi
    for id in $(printf '%s' "$INSTALLED" | jq -r --arg m "@$MARKETPLACE" '.[] | select(.id | endswith($m)) | .id'); do
      claude plugin uninstall "$id" >/dev/null 2>&1 || warn "could not uninstall $id; run: claude plugin uninstall $id"
    done
    claude plugin marketplace remove "$MARKETPLACE" >/dev/null 2>&1 || warn "could not remove the $MARKETPLACE marketplace; run: claude plugin marketplace remove $MARKETPLACE"
    rm -f "$INSTALLED_LIST"
  fi

  DISABLED=$(jq -r '(.disabledMods // [])[]' "$CONFIG" 2>/dev/null || true)
  mkdir -p "$MODS_DIR"
  DIRS=""
  COUNT=0
  OFF=""
  for dir in "$STAGE"/plugins/*/; do
    [ -f "$dir/.claude-plugin/plugin.json" ] || continue
    name=$(basename "$dir")
    if printf '%s\n' "$DISABLED" | grep -qx "$name"; then
      rm -rf "${MODS_DIR:?}/$name"
      OFF="$OFF $name"
      continue
    fi
    rsync -a --delete --exclude .claude-plugin/types "$dir" "$MODS_DIR/$name/"
    DIRS="${DIRS:+$DIRS:}$MODS_DIR/$name"
    COUNT=$((COUNT + 1))
  done
  for dir in "$MODS_DIR"/*/; do
    [ -d "$dir" ] || continue
    name=$(basename "$dir")
    [ -d "$STAGE/plugins/$name" ] || rm -rf "${MODS_DIR:?}/$name"
  done

  [ -s "$SETTINGS" ] || echo '{}' > "$SETTINGS"
  jq -e 'type == "object"' "$SETTINGS" >/dev/null 2>&1 || die "$SETTINGS is not a JSON object; fix it and run again"
  CURRENT=$(jq -r '.env.CLAUDE_CODE_PLUGIN_DIRS // ""' "$SETTINGS")
  OTHERS=$(printf '%s' "$CURRENT" | tr ':' '\n' | grep -vF "$MODS_DIR/" | grep -v '^$' | paste -sd: - || true)
  VALUE="${OTHERS:+$OTHERS:}$DIRS"
  if [ "$CURRENT" != "$VALUE" ]; then
    STAMP=${STAMP:-$(date +%Y%m%d-%H%M%S)}
    cp "$SETTINGS" "$SETTINGS.bak.$STAMP"
    TMP=$(mktemp)
    jq --arg v "$VALUE" '.env = ((.env // {}) + {CLAUDE_CODE_PLUGIN_DIRS: $v})' "$SETTINGS" > "$TMP"
    cat "$TMP" > "$SETTINGS"
    rm -f "$TMP"
  fi
  ok "$COUNT mods from commit $SHA in $MODS_DIR (loaded through CLAUDE_CODE_PLUGIN_DIRS in $SETTINGS)"
  [ -z "$OFF" ] || warn "left off (disabledMods in $CONFIG):$OFF"
fi

echo
ok "done. Open a new Claude Code session to pick it up; later installs reload the mods in open sessions too."
echo "   Per-machine settings: $CONFIG"
