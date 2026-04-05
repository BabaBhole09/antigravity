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

export OLLAMA_HOST="${EIGENT_OLLAMA_URL:?EIGENT_OLLAMA_URL must be set in .env}"
export OLLAMA_BASE_URL="${EIGENT_OLLAMA_URL}"

if [[ ! -d "$PROJECT_ROOT/src" ]]; then
  printf 'Warning: EIGENT_WORKSPACE_ROOT=%s/src does not exist\n' "$PROJECT_ROOT" >&2
fi
export EIGENT_WORKSPACE_ROOT="$PROJECT_ROOT/src"

cd "$PROJECT_ROOT"

if [[ $# -eq 0 ]]; then
  bash "$PROJECT_ROOT/eigent/eigent-local.sh" --health || true
  printf '\n[antigravity] Eigent terminal ready.\n'
  printf '[antigravity] Example: bash scripts/eigent.sh run "plan the next coding step"\n'
  exec bash
fi

if command -v eigent >/dev/null 2>&1; then
  exec eigent "$@"
fi

FALLBACK="$PROJECT_ROOT/eigent/eigent-local.sh"
if [[ ! -x "$FALLBACK" ]]; then
  echo "eigent not found and local fallback is missing or not executable: $FALLBACK" >&2
  exit 1
fi
exec "$FALLBACK" "$@"
