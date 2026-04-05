#!/usr/bin/env bash

set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
PROJECT_ROOT="$(dirname "$SCRIPT_DIR")"
PORT="${ANTIGRAVITY_PORT:-4789}"

read_env_value() {
  local key="$1"
  local env_file="$PROJECT_ROOT/.env"
  if [[ ! -f "$env_file" ]]; then
    return 0
  fi

  awk -F= -v k="$key" '$1 == k { sub(/^[^=]*=/, "", $0); print; exit }' "$env_file" | sed -e 's/^"//' -e 's/"$//'
}

GEMINI_BASE_URL="$(read_env_value GEMINI_BASE_URL)"
GEMINI_KEY_1="$(read_env_value GEMINI_KEY_1)"
EIGENT_OLLAMA_URL="$(read_env_value EIGENT_OLLAMA_URL)"

PASS=0
WARN=0
FAIL=0

pass() { PASS=$((PASS + 1)); printf 'PASS %s\n' "$1"; }
warn() { WARN=$((WARN + 1)); printf 'WARN %s\n' "$1"; }
fail() { FAIL=$((FAIL + 1)); printf 'FAIL %s\n' "$1"; }

check_file() {
  local target="$1" label="$2"
  if [[ -f "$target" ]]; then
    pass "$label"
  else
    fail "$label (missing: $target)"
  fi
}

check_cmd() {
  local cmd="$1" label="$2"
  if command -v "$cmd" >/dev/null 2>&1; then
    pass "$label"
  else
    warn "$label (not found in PATH)"
  fi
}

printf 'Antigravity Coordination Audit (%s)\n' "$(date '+%Y-%m-%d %H:%M:%S')"
printf 'Workspace: %s\n\n' "$PROJECT_ROOT"

check_file "$PROJECT_ROOT/scripts/claude.sh" 'Claude launcher script present'
check_file "$PROJECT_ROOT/scripts/eigent.sh" 'Eigent launcher script present'
check_file "$PROJECT_ROOT/scripts/shell-server.mjs" 'Shell control server present'
check_file "$PROJECT_ROOT/src/calculator/index.html" 'Calculator UI present'
check_file "$PROJECT_ROOT/src/calculator/app.js" 'Calculator logic present'

check_cmd claude 'Claude CLI installed'
check_cmd ollama 'Ollama CLI installed'
check_cmd tmux 'tmux installed for dashboard'
check_cmd jq 'jq installed for Eigent JSON payloads'

if curl -fsS --max-time 4 "http://127.0.0.1:${PORT}/health" >/dev/null 2>&1; then
  pass "Antigravity shell server reachable on :${PORT}"
else
  warn "Antigravity shell server not reachable on :${PORT}"
fi

if [[ -n "${EIGENT_OLLAMA_URL:-}" ]] && curl -fsS --max-time 4 "${EIGENT_OLLAMA_URL}/api/tags" >/dev/null 2>&1; then
  pass "Eigent Ollama backend reachable (${EIGENT_OLLAMA_URL})"
else
  fail 'Eigent Ollama backend unreachable or not configured'
fi

if [[ -n "${GEMINI_BASE_URL:-}" && -n "${GEMINI_KEY_1:-}" ]]; then
  code=$(curl -o /dev/null -w '%{http_code}' -s --max-time 6 -H "Authorization: Bearer ${GEMINI_KEY_1}" "${GEMINI_BASE_URL}/models" 2>/dev/null || echo '000')
  if [[ "$code" =~ ^(200|400)$ ]]; then
    pass "Gemini primary path reachable (key1 HTTP ${code})"
  else
    warn "Gemini key1 path returned HTTP ${code}"
  fi
else
  warn 'Gemini primary path not fully configured in .env'
fi

printf '\nCoordination Summary\n'
printf 'PASS=%d WARN=%d FAIL=%d\n' "$PASS" "$WARN" "$FAIL"

if [[ $FAIL -gt 0 ]]; then
  printf 'GAPS: %d blocking gaps found.\n' "$FAIL"
  exit 1
fi

if [[ $WARN -gt 0 ]]; then
  printf 'GAPS: non-blocking warnings found.\n'
  exit 0
fi

printf 'STATUS: fully coordinated.\n'
