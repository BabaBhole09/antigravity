#!/usr/bin/env bash
# Antigravity Claude launcher
# Priority:  Gemini (4 keys, round-robin) → local LLM (192.168.31.55:5002) → Ollama
# Usage:     bash scripts/claude.sh [claude-args...]

set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
PROJECT_ROOT="$(dirname "$SCRIPT_DIR")"

if [[ ! -f "$PROJECT_ROOT/.env" ]]; then
  echo "Missing $PROJECT_ROOT/.env" >&2
  exit 1
fi

# Load env without overriding current shell
set -a
. "$PROJECT_ROOT/.env"
set +a

# ── Locate claude binary ─────────────────────────────────────────────────────
CLAUDE_BIN=""
if command -v claude >/dev/null 2>&1; then
  CLAUDE_BIN="$(command -v claude)"
elif [[ -x "$PROJECT_ROOT/node_modules/.bin/claude" ]]; then
  CLAUDE_BIN="$PROJECT_ROOT/node_modules/.bin/claude"
else
  echo "claude CLI not found. Run: npm install in $PROJECT_ROOT" >&2
  exit 1
fi

# ── Backend probe helpers ────────────────────────────────────────────────────
_probe_gemini() {
  local key="$1"
  local code
  code=$(curl -o /dev/null -w "%{http_code}" -s --max-time 6 \
    -H "Authorization: Bearer ${key}" \
    "${GEMINI_BASE_URL}/models" 2>/dev/null || echo "000")
  [[ "$code" =~ ^(200|400)$ ]]   # 400 = bad model param but endpoint alive
}

_probe_local_llm() {
  local code
  code=$(curl -o /dev/null -w "%{http_code}" -s --max-time 5 \
    -H "Authorization: Bearer local-dev-key" \
    "${LOCAL_LLM_BASE_URL}/v1/models" 2>/dev/null || echo "000")
  [[ "$code" =~ ^(200|400|401)$ ]]
}

_probe_ollama() {
  curl -fsS --max-time 5 "${EIGENT_OLLAMA_URL}/api/tags" >/dev/null 2>&1
}

# ── Backend selection ────────────────────────────────────────────────────────
_ACTIVE_BACKEND=""
_ACTIVE_KEY=""

_select_gemini() {
  local keys=("${GEMINI_KEY_1}" "${GEMINI_KEY_2}" "${GEMINI_KEY_3}" "${GEMINI_KEY_4}")
  for k in "${keys[@]}"; do
    if _probe_gemini "$k"; then
      _ACTIVE_KEY="$k"
      _ACTIVE_BACKEND="gemini"
      return 0
    fi
  done
  return 1
}

_apply_gemini() {
  export ANTHROPIC_API_KEY="${_ACTIVE_KEY}"
  export ANTHROPIC_BASE_URL="${GEMINI_BASE_URL}"
  export ANTHROPIC_MODEL="${GEMINI_MODEL}"
  export ANTHROPIC_SMALL_FAST_MODEL="${GEMINI_SMALL_MODEL}"
  export ANTHROPIC_DEFAULT_OPUS_MODEL="${GEMINI_MODEL}"
  export ANTHROPIC_DEFAULT_SONNET_MODEL="${GEMINI_MODEL}"
  export ANTHROPIC_DEFAULT_HAIKU_MODEL="${GEMINI_SMALL_MODEL}"
  export CLAUDE_CODE_SUBAGENT_MODEL="${GEMINI_MODEL}"
}

_apply_local_llm() {
  export ANTHROPIC_API_KEY="local-dev-key"
  export ANTHROPIC_BASE_URL="${LOCAL_LLM_BASE_URL}"
  export ANTHROPIC_MODEL="${LOCAL_LLM_MODEL}"
  export ANTHROPIC_SMALL_FAST_MODEL="${LOCAL_LLM_SMALL_MODEL}"
  export ANTHROPIC_DEFAULT_OPUS_MODEL="${LOCAL_LLM_MODEL}"
  export ANTHROPIC_DEFAULT_SONNET_MODEL="${LOCAL_LLM_MODEL}"
  export ANTHROPIC_DEFAULT_HAIKU_MODEL="${LOCAL_LLM_SMALL_MODEL}"
  export CLAUDE_CODE_SUBAGENT_MODEL="${LOCAL_LLM_MODEL}"
  _ACTIVE_BACKEND="local_llm"
}

_apply_ollama() {
  local model="${EIGENT_MODEL:-qwen2.5-coder:7b}"
  export ANTHROPIC_API_KEY="ollama-local"
  export ANTHROPIC_BASE_URL="${EIGENT_OLLAMA_URL}/v1"
  export ANTHROPIC_MODEL="${model}"
  export ANTHROPIC_SMALL_FAST_MODEL="${model}"
  export ANTHROPIC_DEFAULT_OPUS_MODEL="${model}"
  export ANTHROPIC_DEFAULT_SONNET_MODEL="${model}"
  export ANTHROPIC_DEFAULT_HAIKU_MODEL="${model}"
  export CLAUDE_CODE_SUBAGENT_MODEL="${model}"
  _ACTIVE_BACKEND="ollama"
}

# ── Selection loop ───────────────────────────────────────────────────────────
printf '[antigravity] Probing backends...\n'

if _select_gemini; then
  _apply_gemini
  printf '[antigravity] Backend: GEMINI  model=%s  url=%s\n' \
    "${ANTHROPIC_MODEL}" "${ANTHROPIC_BASE_URL}"
elif _probe_local_llm; then
  _apply_local_llm
  printf '[antigravity] Backend: LOCAL_LLM  model=%s  url=%s\n' \
    "${ANTHROPIC_MODEL}" "${ANTHROPIC_BASE_URL}"
elif _probe_ollama; then
  _apply_ollama
  printf '[antigravity] Backend: OLLAMA  model=%s  url=%s\n' \
    "${ANTHROPIC_MODEL}" "${ANTHROPIC_BASE_URL}"
else
  printf '[antigravity] ERROR: all backends unreachable. Run scripts/report.sh for details.\n' >&2
  exit 1
fi

export CLAUDE_CONFIG_DIR="$PROJECT_ROOT/.claude"

cd "$PROJECT_ROOT"
exec "$CLAUDE_BIN" "$@"
