#!/usr/bin/env bash

set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
PROJECT_ROOT="$(dirname "$SCRIPT_DIR")"
PROFILE_NAME="Antigravity"
WINDOW_FLAG="--reuse-window"
DRY_RUN=0
EXTRA_ARGS=()

while [[ $# -gt 0 ]]; do
  case "$1" in
    --new-window)
      WINDOW_FLAG="--new-window"
      ;;
    --reuse-window)
      WINDOW_FLAG="--reuse-window"
      ;;
    --dry-run)
      DRY_RUN=1
      ;;
    --)
      shift
      EXTRA_ARGS+=("$@")
      break
      ;;
    *)
      EXTRA_ARGS+=("$1")
      ;;
  esac
  shift
done

if ! command -v code >/dev/null 2>&1; then
  echo "VS Code CLI 'code' not found" >&2
  exit 1
fi

CMD=(code "$WINDOW_FLAG" --profile "$PROFILE_NAME" "$PROJECT_ROOT/antigravity.code-workspace")
if [[ ${#EXTRA_ARGS[@]} -gt 0 ]]; then
  CMD+=("${EXTRA_ARGS[@]}")
fi

if [[ $DRY_RUN -eq 1 ]]; then
  printf '%q ' "${CMD[@]}"
  printf '\n'
  exit 0
fi

exec "${CMD[@]}"
