#!/usr/bin/env bash

set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
PROJECT_ROOT="$(dirname "$SCRIPT_DIR")"
PORT="${ANTIGRAVITY_PORT:-4789}"
OPEN_BROWSER=0
SAFE_MODE="${ANTIGRAVITY_SAFE_MODE:-0}"
BACKGROUND=0

usage() {
  cat <<'EOF'
Antigravity shell app launcher

Usage:
  shell-app.sh [--open] [--background] [--safe-mode] [--port PORT]
EOF
}

while [[ $# -gt 0 ]]; do
  case "$1" in
    --open)
      OPEN_BROWSER=1
      ;;
    --background)
      BACKGROUND=1
      ;;
    --safe-mode)
      SAFE_MODE=1
      ;;
    --port)
      shift
      PORT="${1:?missing port}"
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

URL="http://127.0.0.1:${PORT}"
SERVER_CMD=(node "$PROJECT_ROOT/scripts/shell-server.mjs")

find_listener_pid() {
  if ! command -v ss >/dev/null 2>&1; then
    return 1
  fi

  local line
  line="$(ss -ltnp 2>/dev/null | awk -v p=":${PORT}" '$4 ~ p { print; exit }')"
  if [[ -z "$line" ]]; then
    return 1
  fi

  sed -n 's/.*pid=\([0-9]\+\).*/\1/p' <<<"$line"
}

stop_existing_listener() {
  local existing_pid
  existing_pid="$(find_listener_pid || true)"
  if [[ -n "$existing_pid" ]]; then
    kill "$existing_pid" >/dev/null 2>&1 || true
    sleep 0.4
  fi

  if [[ -f "$PROJECT_ROOT/.antigravity-shell.pid" ]]; then
    local pid
    pid="$(cat "$PROJECT_ROOT/.antigravity-shell.pid" 2>/dev/null || true)"
    if [[ -n "$pid" ]] && kill -0 "$pid" >/dev/null 2>&1; then
      kill "$pid" >/dev/null 2>&1 || true
      sleep 0.2
    fi
    rm -f "$PROJECT_ROOT/.antigravity-shell.pid"
  fi
}

if [[ $BACKGROUND -eq 1 ]]; then
  stop_existing_listener
  ANTIGRAVITY_PORT="$PORT" ANTIGRAVITY_SAFE_MODE="$SAFE_MODE" ANTIGRAVITY_NO_SELFLOG=1 "${SERVER_CMD[@]}" >/tmp/antigravity-shell.log 2>&1 &
  bg_pid=$!
  echo "$bg_pid" > "$PROJECT_ROOT/.antigravity-shell.pid"
  sleep 1
  if ! kill -0 "$bg_pid" >/dev/null 2>&1; then
    echo "[antigravity] shell app failed to start; tail of log:" >&2
    tail -n 20 /tmp/antigravity-shell.log >&2 || true
    exit 1
  fi
else
  if [[ $OPEN_BROWSER -eq 1 && -x /usr/bin/xdg-open ]]; then
    (sleep 1; xdg-open "$URL" >/dev/null 2>&1 || true) &
  fi
  printf '[antigravity] Shell app: %s\n' "$URL"
  exec env ANTIGRAVITY_PORT="$PORT" ANTIGRAVITY_SAFE_MODE="$SAFE_MODE" "${SERVER_CMD[@]}"
fi

printf '[antigravity] Shell app started in background: %s\n' "$URL"

if [[ $OPEN_BROWSER -eq 1 && -x /usr/bin/xdg-open ]]; then
  xdg-open "$URL" >/dev/null 2>&1 || true
fi
