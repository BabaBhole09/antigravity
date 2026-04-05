#!/usr/bin/env bash

set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
PROJECT_ROOT="$(dirname "$SCRIPT_DIR")"
PORT="4791"
SERVER_PID=""

pass() {
  printf 'OK  %s\n' "$1"
}

fail() {
  printf 'ERR %s\n' "$1" >&2
  exit 1
}

cleanup() {
  if [[ -n "$SERVER_PID" ]] && kill -0 "$SERVER_PID" >/dev/null 2>&1; then
    kill "$SERVER_PID" >/dev/null 2>&1 || true
  fi
}
trap cleanup EXIT

bash -n "$PROJECT_ROOT/scripts/startup-dashboard.sh"
bash -n "$PROJECT_ROOT/scripts/dashboard.sh"
bash -n "$PROJECT_ROOT/scripts/open-vscode.sh"
bash -n "$PROJECT_ROOT/scripts/profile-bootstrap.sh"
bash -n "$PROJECT_ROOT/scripts/shell-app.sh"
bash -n "$PROJECT_ROOT/scripts/antigravity"
bash -n "$PROJECT_ROOT/scripts/calculator.sh"
bash -n "$PROJECT_ROOT/scripts/coordination-audit.sh"
pass 'shell syntax checks'

DRY_RUN_OUTPUT=$(bash "$PROJECT_ROOT/scripts/startup-dashboard.sh" --dry-run)
grep -q 'report.sh' <<< "$DRY_RUN_OUTPUT" || fail 'dashboard dry-run missing report pane'
grep -q 'claude.sh' <<< "$DRY_RUN_OUTPUT" || fail 'dashboard dry-run missing claude pane'
grep -q 'eigent.sh' <<< "$DRY_RUN_OUTPUT" || fail 'dashboard dry-run missing eigent pane'
pass 'dashboard dry-run wiring'

PROFILE_OUTPUT=$(bash "$PROJECT_ROOT/scripts/profile-bootstrap.sh" --dry-run)
grep -q 'Profile: Antigravity' <<< "$PROFILE_OUTPUT" || fail 'profile bootstrap missing profile banner'
grep -q 'would-install extension anthropic.claude-code' <<< "$PROFILE_OUTPUT" || fail 'profile bootstrap missing extension install plan'
pass 'profile bootstrap dry-run'

cd "$PROJECT_ROOT"
ANTIGRAVITY_PORT="$PORT" ANTIGRAVITY_SAFE_MODE=1 node scripts/shell-server.mjs >/tmp/antigravity-shell-smoke.log 2>&1 &
SERVER_PID="$!"

READY=0
for _ in {1..20}; do
  if curl -fsS "http://127.0.0.1:${PORT}/health" >/dev/null 2>&1; then
    READY=1
    break
  fi
  sleep 0.2
done

[[ "$READY" -eq 1 ]] || fail 'shell server readiness timed out'

curl -fsS "http://127.0.0.1:${PORT}/health" | grep -q 'Antigravity Shell' || fail 'shell health endpoint failed'
curl -fsS "http://127.0.0.1:${PORT}/api/report" | grep -q 'PRIMARY BACKEND AVAILABLE' || fail 'shell report endpoint failed'
curl -fsS "http://127.0.0.1:${PORT}/api/coordination-audit" | grep -q 'Coordination Summary' || fail 'coordination audit endpoint failed'
curl -fsS "http://127.0.0.1:${PORT}/calculator" | grep -q 'Scientific Calculator' || fail 'calculator page endpoint failed'
curl -fsS "http://127.0.0.1:${PORT}/calculator/app.js" | grep -q 'sanitizeAndEvaluate' || fail 'calculator script endpoint failed'
TOKEN=$(curl -fsS "http://127.0.0.1:${PORT}/api/session" | sed -n 's/.*"token":"\([^"]*\)".*/\1/p')
[[ -n "$TOKEN" ]] || fail 'shell session token missing'
curl -fsS -X POST "http://127.0.0.1:${PORT}/api/action/dashboard" \
  -H "Origin: http://127.0.0.1:${PORT}" \
  -H "x-antigravity-token: ${TOKEN}" \
  | grep -q 'safe' || fail 'shell dashboard action not in safe mode'
curl -fsS -X POST "http://127.0.0.1:${PORT}/api/action/vscode" \
  -H "Origin: http://127.0.0.1:${PORT}" \
  -H "x-antigravity-token: ${TOKEN}" \
  | grep -q 'open-vscode.sh' || fail 'shell vscode action wiring failed'
curl -fsS -X POST "http://127.0.0.1:${PORT}/api/action/calculator" \
  -H "Origin: http://127.0.0.1:${PORT}" \
  -H "x-antigravity-token: ${TOKEN}" \
  | grep -q 'calculator.sh' || fail 'shell calculator action wiring failed'
curl -fsS -X POST "http://127.0.0.1:${PORT}/api/action/coordination-audit" \
  -H "Origin: http://127.0.0.1:${PORT}" \
  -H "x-antigravity-token: ${TOKEN}" \
  | grep -q 'Coordination Summary' || fail 'shell coordination-audit action wiring failed'
pass 'shell app safe-mode endpoints'

printf 'RESULT: smoke checks passed\n'
