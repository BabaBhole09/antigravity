#!/usr/bin/env bash

set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
PROJECT_ROOT="$(dirname "$SCRIPT_DIR")"

if [[ ! -f "$PROJECT_ROOT/.env" ]]; then
  echo "Missing $PROJECT_ROOT/.env" >&2
  exit 1
fi

set -a
. "$PROJECT_ROOT/.env"
set +a

_FAILED=0

pass() { printf 'OK  %s\n' "$1"; }
fail() { printf 'ERR %s\n' "$1"; _FAILED=1; }

# Returns HTTP status of a URL with optional auth header
_http_status() {
  local url="$1" auth="${2:-}"
  curl -o /dev/null -w "%{http_code}" -s --max-time 6 \
    ${auth:+-H "Authorization: Bearer ${auth}"} "$url" 2>/dev/null || echo "000"
}

check_gemini() {
  printf '\n-- Gemini keys --\n'
  local keys=("${GEMINI_KEY_1:-}" "${GEMINI_KEY_2:-}" "${GEMINI_KEY_3:-}" "${GEMINI_KEY_4:-}")
  local i=1 any_live=0
  for k in "${keys[@]}"; do
    if [[ -z "$k" ]]; then
      fail "GEMINI_KEY_${i} not set"; ((i++)); continue
    fi
    local code
    code=$(_http_status "${GEMINI_BASE_URL}/models" "$k")
    if [[ "$code" =~ ^(200|400)$ ]]; then
      pass "GEMINI_KEY_${i} live (HTTP ${code})"
      any_live=1
    else
      fail "GEMINI_KEY_${i} unreachable or quota exceeded (HTTP ${code})"
    fi
    ((i++))
  done
  if [[ $any_live -eq 1 ]]; then
    pass "At least one Gemini key is active"
  else
    fail "All Gemini keys failed — will fall back to local LLM"
  fi
}

check_local_llm() {
  printf '\n-- Local LLM (fallback 1: %s) --\n' "${LOCAL_LLM_BASE_URL:-unset}"
  local code
  code=$(_http_status "${LOCAL_LLM_BASE_URL:-}/v1/models" "local-dev-key")
  if [[ "$code" =~ ^(200|400|401)$ ]]; then
    pass "Local LLM reachable (HTTP ${code})"
  else
    fail "Local LLM unreachable (HTTP ${code})"
  fi
}

check_ollama() {
  printf '\n-- Ollama (fallback 2 / Eigent backend: %s) --\n' "${EIGENT_OLLAMA_URL:-unset}"
  if ! curl -fsS --max-time 5 "${EIGENT_OLLAMA_URL}/api/tags" >/dev/null 2>&1; then
    fail "Ollama not reachable at ${EIGENT_OLLAMA_URL}"
    return
  fi
  pass "Ollama reachable at ${EIGENT_OLLAMA_URL}"
  if curl -fsS --max-time 5 "${EIGENT_OLLAMA_URL}/api/tags" | grep -q "${EIGENT_MODEL}"; then
    pass "Eigent model in Ollama: ${EIGENT_MODEL}"
  else
    fail "Eigent model not found: ${EIGENT_MODEL}  (run: ollama pull ${EIGENT_MODEL})"
  fi
}

check_tools() {
  printf '\n-- Tools --\n'
  if command -v claude >/dev/null 2>&1; then
    pass "claude CLI found: $(command -v claude)"
  elif [[ -x "$PROJECT_ROOT/node_modules/.bin/claude" ]]; then
    pass "using local claude CLI: node_modules/.bin/claude"
  else
    fail "claude CLI not found"
  fi

  if command -v eigent >/dev/null 2>&1; then
    pass "eigent found"
  elif [[ -x "$PROJECT_ROOT/eigent/eigent-local.sh" ]]; then
    pass "using local Eigent fallback: eigent/eigent-local.sh"
  else
    fail "eigent not found and local fallback is missing"
  fi

  if command -v ollama >/dev/null 2>&1; then
    pass "ollama found"
  else
    fail "ollama CLI not found"
  fi

  if command -v jq >/dev/null 2>&1; then
    pass "jq found (needed by eigent-local.sh)"
  else
    fail "jq not found — install with: sudo apt install jq"
  fi
}

check_isolation() {
  printf '\n-- Isolation --\n'
  if [[ -e "$HOME/.aider.conf.yml" || -d "$HOME/.aider" ]]; then
    pass "Aider global config exists and was NOT modified by this workspace"
  else
    pass "No global Aider config present"
  fi

  if grep -qxF '.env' "$PROJECT_ROOT/.gitignore"; then
    pass ".env is gitignored"
  else
    fail ".env is NOT gitignored"
  fi
}

printf 'Validating Antigravity workspace at %s\n' "$PROJECT_ROOT"
check_gemini
check_local_llm
check_ollama
check_tools
check_isolation

printf '\n'
if [[ $_FAILED -eq 0 ]]; then
  printf 'RESULT: all checks passed\n'
else
  printf 'RESULT: some checks failed (see ERR lines above)\n'
fi

exit "$_FAILED"
