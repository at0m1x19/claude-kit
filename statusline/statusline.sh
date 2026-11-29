#!/usr/bin/env bash
# claude-kit status line for Claude Code.
#
# Line 1: repo · branch (or worktree) · session name · PR · AWS profile
# Line 2: model · effort │ context bar │ session cost │ plan limits or gateway spend
#
# Claude Code pipes session JSON on stdin. Needs jq. Compatible with macOS bash 3.2.
# Optional config: ~/.claude/claude-kit.json ("prodAwsProfiles": [...]) to paint a
# prod AWS profile red.

input=$(cat)
CONFIG="${CLAUDE_KIT_CONFIG:-${CLAUDE_CONFIG_DIR:-$HOME/.claude}/claude-kit.json}"

# Colors (Claude Code renders ANSI)
R=$'\033[0m'; DIM=$'\033[2m'; B=$'\033[1m'
RED=$'\033[31m'; GRN=$'\033[32m'; YEL=$'\033[33m'; BLU=$'\033[34m'; MAG=$'\033[35m'; CYN=$'\033[36m'

US=$'\x1f'
IFS="$US" read -r MODEL EFFORT CWD PROJ REPO GITWT WTNAME WTBRANCH SNAME PRNUM PRSTATE \
  CTX COST H5 H5RESET D7 D7RESET SPCT SUSD SLIM SPER <<EOF
$(printf '%s' "$input" | jq -r 'def f(x): (try x catch "") | if . == null then "" else tostring end | gsub("[\n\r\u001f]"; " ");
  def when(x): f(x | if type == "number" then (if . > 100000000000 then . / 1000 else . end | floor)
    elif type != "string" or . == "" or test("^[0-9]+$") then .
    else (sub("\\.[0-9]+"; "") | sub("(\\+00:?00)$"; "Z") | try fromdateiso8601 catch "") end);
  def pct(x): f(x | if type == "number" then floor elif type == "string" and test("^[0-9.]+$") then (tonumber | floor) else "" end);
  [
  f(.model | if type == "object" then (.display_name // .id // "?") elif type == "string" then . else "?" end),
  f(.effort.level // ""),
  f(.workspace.current_dir // .cwd // ""),
  f(.workspace.project_dir // ""),
  f(.workspace.repo.name // ""),
  f(.workspace.git_worktree // ""),
  f(.worktree.name // ""),
  f(.worktree.branch // ""),
  f(.session_name // ""),
  f(.pr.number // ""),
  f(.pr.review_state // ""),
  (pct(.context_window.used_percentage) | if . == "" then "0" else . end),
  f(.cost.total_cost_usd // 0 | if type == "number" then . elif type == "string" and test("^[0-9.]+$") then tonumber else 0 end),
  pct(.rate_limits.five_hour.used_percentage),
  when(.rate_limits.five_hour.resets_at // ""),
  pct(.rate_limits.seven_day.used_percentage),
  when(.rate_limits.seven_day.resets_at // ""),
  pct(.rate_limits.spend_limit.used_percentage),
  pct(.rate_limits.spend_limit.used_usd),
  pct(.rate_limits.spend_limit.limit_usd),
  f(.rate_limits.spend_limit.period // "")
] | join("\u001f")' 2>/dev/null)
EOF
MODEL=${MODEL:-?}; CTX=${CTX:-0}

# green < 50, yellow < 80, red >= 80
pct_color() {
  if [ "${1:-0}" -ge 80 ] 2>/dev/null; then printf '%s' "$RED"
  elif [ "${1:-0}" -ge 50 ] 2>/dev/null; then printf '%s' "$YEL"
  else printf '%s' "$GRN"; fi
}

bar() { # 10-cell bar for a 0..100 percentage
  local p=${1:-0} n i out=""
  [ "$p" -gt 100 ] 2>/dev/null && p=100
  n=$(( p / 10 ))
  i=0; while [ $i -lt 10 ]; do
    if [ $i -lt $n ]; then out="${out}▓"; else out="${out}░"; fi
    i=$((i + 1))
  done
  printf '%s' "$out"
}

mini_bar() { # 8-cell bar for a 0..100 percentage
  local p=${1:-0} n i out=""
  [ "$p" -gt 100 ] 2>/dev/null && p=100
  n=$(( (p * 8 + 50) / 100 ))
  [ "$p" -gt 0 ] && [ "$n" -eq 0 ] && n=1
  i=0; while [ $i -lt 8 ]; do
    if [ $i -lt $n ]; then out="${out}▰"; else out="${out}▱"; fi
    i=$((i + 1))
  done
  printf '%s' "$out"
}

time_left() { # epoch seconds → 42m, 3h57, 4d 6h; nothing when past or unknown
  local at=$1 left
  case "$at" in ''|*[!0-9]*) return ;; esac
  [ ${#at} -gt 11 ] && at=$((at / 1000))
  left=$(( (at - $(date +%s)) / 60 ))
  [ "$left" -gt 0 ] 2>/dev/null || return
  if [ "$left" -lt 60 ]; then printf '%dm' "$left"
  elif [ "$left" -lt 1440 ]; then printf '%dh%02d' $((left / 60)) $((left % 60))
  else printf '%dd %dh' $((left / 1440)) $((left % 1440 / 60)); fi
}

limit() { # " │ 5h ▰▰▱▱▱▱▱▱ 21% ↻ 3h57"
  [ -n "$2" ] || return
  local c left
  c=$(pct_color "$2"); left=$(time_left "$3")
  printf ' %s│%s %s %s%s %s%%%s' "$DIM" "$R" "$1" "$c" "$(mini_bar "$2")" "$2" "$R"
  [ -n "$left" ] && printf ' %s↻ %s%s' "$DIM" "$left" "$R"
}

# ---------- line 1: where am I ----------
DIR="${CWD:-$PROJ}"
[ -z "$REPO" ] && REPO=$(basename "${PROJ:-$DIR}")

BRANCH=""
if [ -n "$DIR" ] && git -C "$DIR" rev-parse --is-inside-work-tree >/dev/null 2>&1; then
  BRANCH=$(git -C "$DIR" branch --show-current 2>/dev/null)
  [ -z "$BRANCH" ] && BRANCH="@$(git -C "$DIR" rev-parse --short HEAD 2>/dev/null)"
  DIRTY_CACHE="${TMPDIR:-/tmp}/claude-kit-dirty-$(printf '%s' "$DIR" | cksum | cut -d' ' -f1)"
  NOW=$(date +%s)
  TS=0; DIRTY=""
  read -r TS DIRTY 2>/dev/null < "$DIRTY_CACHE"
  case "$TS" in ''|*[!0-9]*) TS=0 ;; esac
  if [ $((NOW - TS)) -ge 15 ] || [ -z "$DIRTY" ]; then
    DIRTY=$(git --no-optional-locks -C "$DIR" status --porcelain 2>/dev/null | head -n 500 | wc -l | tr -d ' ')
    printf '%s %s\n' "$NOW" "$DIRTY" 2>/dev/null > "$DIRTY_CACHE"
  fi
fi
[ -z "$BRANCH" ] && BRANCH="$WTBRANCH"

L1="${B}${CYN}${REPO}${R}"
if [ -n "$WTNAME" ]; then
  L1="$L1 ${DIM}·${R} ${MAG}wt:${WTNAME}${R}"
elif [ -n "$GITWT" ]; then
  L1="$L1 ${DIM}·${R} ${MAG}wt:${GITWT}${R}"
fi
if [ -n "$BRANCH" ]; then
  L1="$L1 ${DIM}·${R} ${DIM}Branch:${R} ${BLU}${BRANCH}${R}"
  [ "${DIRTY:-0}" -gt 0 ] 2>/dev/null && L1="$L1 ${DIM}·${R} ${DIM}Uncommitted changes:${R} ${YEL}${DIRTY}${R}"
fi
[ -n "$SNAME" ] && L1="$L1 ${DIM}·${R} ${SNAME}"
if [ -n "$PRNUM" ]; then
  case "$PRSTATE" in
    approved) PC=$GRN ;; changes_requested) PC=$RED ;; draft) PC=$DIM ;; *) PC=$YEL ;;
  esac
  L1="$L1 ${DIM}·${R} ${PC}PR#${PRNUM}${R}"
fi

# AWS profile: red when it looks like prod (list in ~/.claude/claude-kit.json)
if [ -n "$AWS_PROFILE" ]; then
  PRODS="prod production prd"
  if [ -f "$CONFIG" ]; then
    if CFG=$(jq -er 'if has("prodAwsProfiles") then (.prodAwsProfiles | join(" ")) else "__default__" end' "$CONFIG" 2>/dev/null); then
      [ "$CFG" != "__default__" ] && PRODS="$CFG"
    fi
  fi
  IS_PROD=0
  LOWER=$(printf '%s' "$AWS_PROFILE" | tr '[:upper:]' '[:lower:]')
  set -f
  for p in $PRODS; do
    p=$(printf '%s' "$p" | tr '[:upper:]' '[:lower:]')
    case "-$(printf '%s' "$LOWER" | tr '_.:/' '----')-" in
      *"-$p-"*) IS_PROD=1 ;;
    esac
  done
  set +f
  if [ $IS_PROD -eq 1 ]; then
    L1="$L1 ${DIM}·${R} ${B}${RED}aws:${AWS_PROFILE}${R}"
  else
    L1="$L1 ${DIM}·${R} ${DIM}aws:${AWS_PROFILE}${R}"
  fi
fi

# ---------- line 2: what does it cost ----------
L2="${MODEL}"
[ -n "$EFFORT" ] && L2="$L2 ${DIM}${EFFORT}${R}"

CC=$(pct_color "$CTX")
L2="$L2 ${DIM}│${R} ${CC}$(bar "$CTX") ${CTX}%${R}"

COST_FMT=$(export LC_ALL=C; printf '$%.2f' "${COST:-0}" 2>/dev/null) || COST_FMT="\$$COST"
L2="$L2 ${DIM}│${R} ${COST_FMT}"

if [ -n "$SPCT" ]; then
  # Behind a company gateway with a spend limit
  SC=$(pct_color "$SPCT")
  if [ -n "$SUSD" ] && [ -n "$SLIM" ]; then
    L2="$L2 ${DIM}│${R} ${SC}spend \$${SUSD}/\$${SLIM} (${SPCT}%)${R}"
  else
    L2="$L2 ${DIM}│${R} ${SC}spend ${SPCT}%${R}"
  fi
  [ -n "$SPER" ] && L2="$L2 ${DIM}${SPER}${R}"
elif [ -n "$H5" ] || [ -n "$D7" ]; then
  # claude.ai Pro/Max subscription
  L2="$L2$(limit 5h "$H5" "$H5RESET")$(limit 7d "$D7" "$D7RESET")"
fi

printf '%s\n%s\n' "$L1" "$L2"
