#!/usr/bin/env bash

set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
PROJECT_ROOT="$(dirname "$SCRIPT_DIR")"
SESSION_NAME="antigravity"
ATTACH=1
RESET=0
DRY_RUN=0

usage() {
  cat <<'EOF'
Antigravity startup dashboard

Usage:
  startup-dashboard.sh [--detach] [--reset] [--dry-run] [--session NAME]

Behavior:
  - opens report, Claude, and Eigent panes together in tmux
  - reuses an existing session unless --reset is provided
EOF
}

while [[ $# -gt 0 ]]; do
  case "$1" in
    --detach)
      ATTACH=0
      ;;
    --reset)
      RESET=1
      ;;
    --dry-run)
      DRY_RUN=1
      ATTACH=0
      ;;
    --session)
      shift
      SESSION_NAME="${1:?missing session name}"
      ;;
    --help|-h)
      usage
      exit 0
      ;;
    *)
      echo "Unknown argument: $1" >&2
      usage >&2
      exit 1
      ;;
  esac
  shift
done

if ! command -v tmux >/dev/null 2>&1; then
  echo "tmux is required. Install it first." >&2
  exit 1
fi

report_cmd="cd '$PROJECT_ROOT' && bash scripts/report.sh; printf '\n[antigravity] Report pane ready.\n'; exec bash"
claude_cmd="cd '$PROJECT_ROOT' && bash scripts/claude.sh"
eigent_cmd="cd '$PROJECT_ROOT' && bash scripts/eigent.sh"
report_cmd_quoted=$(printf '%q' "$report_cmd")
claude_cmd_quoted=$(printf '%q' "$claude_cmd")
eigent_cmd_quoted=$(printf '%q' "$eigent_cmd")

if [[ $DRY_RUN -eq 1 ]]; then
  printf 'tmux new-session -d -s %s\n' "$SESSION_NAME"
  printf 'tmux send-keys -t %s:0.0 %q C-m\n' "$SESSION_NAME" "$report_cmd"
  printf 'tmux split-window -h -t %s:0 %q\n' "$SESSION_NAME" "$claude_cmd"
  printf 'tmux split-window -v -t %s:0.0 %q\n' "$SESSION_NAME" "$eigent_cmd"
  exit 0
fi

if tmux has-session -t "$SESSION_NAME" 2>/dev/null; then
  if [[ $RESET -eq 1 ]]; then
    tmux kill-session -t "$SESSION_NAME"
  else
    if [[ $ATTACH -eq 1 ]]; then
      exec tmux attach-session -t "$SESSION_NAME"
    fi
    printf '[antigravity] Session already running: %s\n' "$SESSION_NAME"
    exit 0
  fi
fi

tmux new-session -d -s "$SESSION_NAME" -n mission
tmux set-option -t "$SESSION_NAME" remain-on-exit on >/dev/null
tmux set-option -t "$SESSION_NAME" mouse on >/dev/null
tmux send-keys -t "$SESSION_NAME":mission.0 "bash -lc ${report_cmd_quoted}" C-m
tmux split-window -h -t "$SESSION_NAME":mission "bash -lc ${claude_cmd_quoted}"
tmux split-window -v -t "$SESSION_NAME":mission.0 "bash -lc ${eigent_cmd_quoted}"
tmux select-layout -t "$SESSION_NAME":mission tiled >/dev/null
tmux select-pane -t "$SESSION_NAME":mission.0 -T REPORT
tmux select-pane -t "$SESSION_NAME":mission.1 -T CLAUDE
tmux select-pane -t "$SESSION_NAME":mission.2 -T EIGENT

if [[ $ATTACH -eq 1 ]]; then
  exec tmux attach-session -t "$SESSION_NAME"
fi

printf '[antigravity] Dashboard started in tmux session %s\n' "$SESSION_NAME"
