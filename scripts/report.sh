#!/usr/bin/env bash
# Antigravity backend status reporter
# Shows which LLM backends are live, which Gemini keys work, and which models
# are available — without starting Claude Code.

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

# ── Colors ───────────────────────────────────────────────────────────────────
GREEN='\033[0;32m'
RED='\033[0;31m'
YELLOW='\033[1;33m'
CYAN='\033[0;36m'
BOLD='\033[1m'
NC='\033[0m'

live()  { printf "${GREEN}  LIVE${NC}  %s\n" "$1"; }
dead()  { printf "${RED}  DEAD${NC}  %s\n" "$1"; }
warn()  { printf "${YELLOW}  WARN${NC}  %s\n" "$1"; }
info()  { printf "${CYAN}  INFO${NC}  %s\n" "$1"; }

_http() {
  local url="$1" auth="${2:-}"
  curl -o /dev/null -w "%{http_code}" -s --max-time 8 \
    ${auth:+-H "Authorization: Bearer ${auth}"} "$url" 2>/dev/null || echo "000"
}

print_header() {
  printf "\n${BOLD}══════════════════════════════════════════════════════════${NC}\n"
  printf "${BOLD}  Antigravity Backend Report  —  %s${NC}\n" "$(date '+%Y-%m-%d %H:%M:%S')"
  printf "${BOLD}══════════════════════════════════════════════════════════${NC}\n"
}

report_gemini() {
  printf "\n${BOLD}── Gemini (Primary) ─────────────────────────────────────${NC}\n"
  info "Endpoint: ${GEMINI_BASE_URL}"
  info "Model:    ${GEMINI_MODEL}"

  local keys=("${GEMINI_KEY_1:-}" "${GEMINI_KEY_2:-}" "${GEMINI_KEY_3:-}" "${GEMINI_KEY_4:-}")
  local i=1 live_count=0

  for k in "${keys[@]}"; do
    if [[ -z "$k" ]]; then
      warn "KEY_${i}: not configured"; i=$((i+1)); continue
    fi

    local short="${k:0:8}...${k: -4}"
    local code
    code=$(_http "${GEMINI_BASE_URL}/models" "$k")

    if [[ "$code" =~ ^(200|400)$ ]]; then
      live "KEY_${i} (${short})  HTTP ${code}"
      live_count=$((live_count+1))
    elif [[ "$code" == "429" ]]; then
      warn "KEY_${i} (${short})  HTTP 429 — quota exceeded"
    elif [[ "$code" == "401" || "$code" == "403" ]]; then
      dead "KEY_${i} (${short})  HTTP ${code} — invalid key"
    else
      dead "KEY_${i} (${short})  HTTP ${code} — unreachable"
    fi
    i=$((i+1))
  done

  printf "\n"
  if [[ $live_count -gt 0 ]]; then
    live "${live_count}/4 Gemini keys active — PRIMARY BACKEND AVAILABLE"
  else
    dead "0/4 Gemini keys active — will fall back to local LLM"
  fi
}

report_local_llm() {
  printf "\n${BOLD}── Local LLM / Fallback 1 ───────────────────────────────${NC}\n"
  info "Endpoint: ${LOCAL_LLM_BASE_URL:-unset}"
  info "Model:    ${LOCAL_LLM_MODEL:-unset}"

  if [[ -z "${LOCAL_LLM_BASE_URL:-}" ]]; then
    warn "LOCAL_LLM_BASE_URL not set in .env"
    return
  fi

  local code
  code=$(_http "${LOCAL_LLM_BASE_URL}/v1/models" "local-dev-key")
  if [[ "$code" =~ ^(200|400|401)$ ]]; then
    live "Reachable (HTTP ${code})"
    # List available models
    local models
    models=$(curl -fsS --max-time 8 \
      -H "Authorization: Bearer local-dev-key" \
      "${LOCAL_LLM_BASE_URL}/v1/models" 2>/dev/null \
      | grep -o '"id":"[^"]*"' | sed 's/"id":"//;s/"//' || echo "")
    if [[ -n "$models" ]]; then
      printf "         Models available:\n"
      while IFS= read -r m; do
        printf "           • %s\n" "$m"
      done <<< "$models"
    fi
  else
    dead "Unreachable (HTTP ${code})"
  fi
}

report_ollama() {
  printf "\n${BOLD}── Ollama / Fallback 2 + Eigent backend ─────────────────${NC}\n"
  info "Endpoint: ${EIGENT_OLLAMA_URL}"
  info "Model:    ${EIGENT_MODEL}"

  if ! curl -fsS --max-time 5 "${EIGENT_OLLAMA_URL}/api/tags" >/dev/null 2>&1; then
    dead "Ollama not reachable at ${EIGENT_OLLAMA_URL}"
    return
  fi

  live "Ollama reachable"

  local tags
  tags=$(curl -fsS --max-time 5 "${EIGENT_OLLAMA_URL}/api/tags" 2>/dev/null || echo '{}')
  local models
  models=$(printf '%s' "$tags" | grep -o '"name":"[^"]*"' | sed 's/"name":"//;s/"//' || echo "")

  if [[ -n "$models" ]]; then
    printf "         Models available:\n"
    while IFS= read -r m; do
      if [[ "$m" == "${EIGENT_MODEL}" ]]; then
        printf "           • %s  ${GREEN}<-- Eigent model${NC}\n" "$m"
      else
        printf "           • %s\n" "$m"
      fi
    done <<< "$models"
  else
    warn "No models listed"
  fi
}

report_active_backend() {
  printf "\n${BOLD}── Active backend (what scripts/claude.sh will use) ─────${NC}\n"

  # Gemini probe
  local keys=("${GEMINI_KEY_1:-}" "${GEMINI_KEY_2:-}" "${GEMINI_KEY_3:-}" "${GEMINI_KEY_4:-}")
  for k in "${keys[@]}"; do
    [[ -z "$k" ]] && continue
    local code
    code=$(_http "${GEMINI_BASE_URL}/models" "$k")
    if [[ "$code" =~ ^(200|400)$ ]]; then
      live "Will use: GEMINI → ${GEMINI_BASE_URL}  model=${GEMINI_MODEL}"
      return
    fi
  done

  # Local LLM probe
  if [[ -n "${LOCAL_LLM_BASE_URL:-}" ]]; then
    local code
    code=$(_http "${LOCAL_LLM_BASE_URL}/v1/models" "local-dev-key")
    if [[ "$code" =~ ^(200|400|401)$ ]]; then
      warn "Will use: LOCAL_LLM → ${LOCAL_LLM_BASE_URL}  model=${LOCAL_LLM_MODEL}"
      return
    fi
  fi

  # Ollama probe
  if curl -fsS --max-time 5 "${EIGENT_OLLAMA_URL}/api/tags" >/dev/null 2>&1; then
    warn "Will use: OLLAMA → ${EIGENT_OLLAMA_URL}  model=${EIGENT_MODEL}"
    return
  fi

  dead "No backend reachable — claude.sh will refuse to start"
}

print_header
report_gemini
report_local_llm
report_ollama
report_active_backend
printf "\n"
