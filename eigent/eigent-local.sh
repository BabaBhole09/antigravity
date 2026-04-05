#!/usr/bin/env bash

set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
PROJECT_ROOT="$(dirname "$SCRIPT_DIR")"
ENV_FILE="$PROJECT_ROOT/.env"

if [[ -f "$ENV_FILE" ]]; then
  set -a
  . "$ENV_FILE"
  set +a
fi

EIGENT_URL="${EIGENT_OLLAMA_URL:-http://127.0.0.1:11434}"
EIGENT_MODEL_NAME="${EIGENT_MODEL:-qwen2.5-coder:7b}"
EIGENT_TIMEOUT_SEC="${EIGENT_TIMEOUT_SEC:-90}"

usage() {
  cat <<'EOF'
Eigent local orchestrator (Ollama backend)

Usage:
  eigent-local.sh --health
  eigent-local.sh --list-models
  eigent-local.sh run "<objective>"
  eigent-local.sh "<objective>"

Behavior:
  - Plans and delegates steps for coding objectives
  - Uses local Ollama endpoint from EIGENT_OLLAMA_URL
  - Uses model from EIGENT_MODEL
EOF
}

require_jq() {
  if ! command -v jq >/dev/null 2>&1; then
    echo "jq is required for safe JSON construction. Install: sudo apt install jq" >&2
    exit 1
  fi
}

require_curl() {
  if ! command -v curl >/dev/null 2>&1; then
    echo "curl is required" >&2
    exit 1
  fi
}

health() {
  require_curl
  if curl -fsS --max-time 5 "${EIGENT_URL}/api/tags" >/dev/null 2>&1; then
    echo "Eigent health: OK (${EIGENT_URL})"
    exit 0
  fi

  echo "Eigent health: FAILED (${EIGENT_URL})" >&2
  exit 1
}

list_models() {
  require_curl
  curl -fsS --max-time 15 "${EIGENT_URL}/api/tags"
}

orchestrate() {
  local objective="$1"

  require_curl
  require_jq

  if [[ -z "$objective" ]]; then
    echo "Objective cannot be empty" >&2
    exit 1
  fi

  local prompt
  prompt=$(cat <<EOF
You are Eigent, a local AI agent orchestrator.

Goal:
${objective}

Output format:
1) Objective understanding
2) Step-by-step execution plan
3) Parallelizable tasks
4) Risks and mitigations
5) First concrete action command

Constraints:
- Assume coding is performed by Claude Code CLI.
- Keep responses concise and actionable.
- Prefer local-first workflows.
EOF
)

  local payload
  payload=$(jq -n \
    --arg model "$EIGENT_MODEL_NAME" \
    --arg prompt "$prompt" \
    '{"model": $model, "prompt": $prompt, "stream": false}')

  curl -fsS --max-time "${EIGENT_TIMEOUT_SEC}" "${EIGENT_URL}/api/generate" \
    -H "Content-Type: application/json" \
    -d "$payload"
}

main() {
  if [[ $# -eq 0 ]]; then
    usage
    exit 0
  fi

  case "$1" in
    --help|-h)
      usage
      ;;
    --health)
      health
      ;;
    --list-models)
      list_models
      ;;
    run)
      shift
      orchestrate "$*"
      ;;
    *)
      orchestrate "$*"
      ;;
  esac
}

main "$@"
