#!/usr/bin/env bash
# claude-kit installer: status line + mods (prod-guard, reply-quote) for Claude Code.
# Safe to run again: it updates what is already installed.
#
#   ./install.sh               install or update everything
#   ./install.sh --no-statusline   only the mods
#   ./install.sh --no-mods         only the status line
set -euo pipefail

KIT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
CLAUDE_DIR="$HOME/.claude"
SETTINGS="$CLAUDE_DIR/settings.json"
CONFIG="$CLAUDE_DIR/claude-kit.json"
MARKETPLACE="gr-kit"
PLUGINS="prod-guard reply-quote"
MIN_VERSION="2.1.287"

DO_STATUS=1; DO_GUARD=1
for arg in "$@"; do
  case "$arg" in
    --no-statusline) DO_STATUS=0 ;;
    --no-mods|--no-guard) DO_GUARD=0 ;;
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
VERSION=$(claude --version 2>/dev/null | awk '{print $1}')
if ! version_ge "${VERSION:-0.0.0}" "$MIN_VERSION"; then
  warn "Claude Code $VERSION is older than $MIN_VERSION: mods will not load. Run: claude update"
fi

mkdir -p "$CLAUDE_DIR"

# ---- shared config ----------------------------------------------------------
if [ ! -f "$CONFIG" ]; then
  cp "$KIT_DIR/config.example.json" "$CONFIG"
  ok "config created: $CONFIG (edit prod profiles and hosts for this machine)"
else
  ok "config kept: $CONFIG"
fi

# ---- status line ------------------------------------------------------------
if [ $DO_STATUS -eq 1 ]; then
  chmod +x "$KIT_DIR/statusline/statusline.sh"
  ln -sf "$KIT_DIR/statusline/statusline.sh" "$CLAUDE_DIR/statusline.sh"
  [ -f "$SETTINGS" ] || echo '{}' > "$SETTINGS"
  jq empty "$SETTINGS" 2>/dev/null || die "$SETTINGS is not valid JSON; fix it and run again"
  CURRENT=$(jq -r '.statusLine.command // ""' "$SETTINGS")
  # shellcheck disable=SC2088  # compares the literal string stored in settings.json
  if [ "$CURRENT" != "~/.claude/statusline.sh" ]; then
    BACKUP="$SETTINGS.bak.$(date +%Y%m%d-%H%M%S)"
    cp "$SETTINGS" "$BACKUP"
    [ -n "$CURRENT" ] && warn "replacing existing statusLine ($CURRENT); backup: $BACKUP"
    TMP=$(mktemp)
    jq '.statusLine = {"type": "command", "command": "~/.claude/statusline.sh", "padding": 0, "refreshInterval": 30}' \
      "$SETTINGS" > "$TMP" && mv "$TMP" "$SETTINGS"
  fi
  ok "status line: ~/.claude/statusline.sh → $KIT_DIR/statusline/statusline.sh"
fi

# ---- mods -----------------------------------------------------------
if [ $DO_GUARD -eq 1 ]; then
  if claude plugin marketplace list 2>/dev/null | grep -q "$MARKETPLACE"; then
    say "updating marketplace $MARKETPLACE"
    claude plugin marketplace update "$MARKETPLACE" >/dev/null
  else
    say "adding marketplace $MARKETPLACE from $KIT_DIR"
    claude plugin marketplace add "$KIT_DIR" >/dev/null
  fi
  INSTALLED=$(claude plugin list 2>/dev/null || true)
  for name in $PLUGINS; do
    id="$name@$MARKETPLACE"
    if printf '%s' "$INSTALLED" | grep -q "$id"; then
      say "updating $id"
      claude plugin update "$id" >/dev/null || warn "update failed; try: claude plugin update $id"
    else
      say "installing $id"
      claude plugin install "$id" >/dev/null
    fi
  done
  ok "mods installed: $PLUGINS (check in a session: /plugin → Installed, /guard, /quote)"
fi

echo
ok "done. Open a new Claude Code session to pick it up."
echo "   Per-machine settings: $CONFIG"
