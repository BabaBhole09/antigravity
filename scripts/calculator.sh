#!/usr/bin/env bash

set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
PROJECT_ROOT="$(dirname "$SCRIPT_DIR")"
PORT="${ANTIGRAVITY_PORT:-4789}"
OPEN_BROWSER=0
OPEN_VSCODE=0

while [[ $# -gt 0 ]]; do
  case "$1" in
    --open)
      OPEN_BROWSER=1
      ;;
    --help|-h)
      cat <<'EOF'
Open or assign the Antigravity scientific calculator project.

Usage:
  calculator.sh [--open] [--vscode]
EOF
      exit 0
      ;;
    --vscode)
      OPEN_VSCODE=1
      ;;
    *)
      echo "Unknown argument: $1" >&2
      exit 1
      ;;
  esac
  shift
done

URL="http://127.0.0.1:${PORT}/calculator"
CALC_ROOT="$PROJECT_ROOT/src/calculator"

if [[ -x /usr/bin/xdg-open && $OPEN_BROWSER -eq 1 ]]; then
  xdg-open "$URL" >/dev/null 2>&1 || true
fi

if [[ $OPEN_VSCODE -eq 1 ]]; then
  bash "$PROJECT_ROOT/scripts/open-vscode.sh" --new-window "$CALC_ROOT"
fi

printf '[antigravity] calculator app: %s\n' "$URL"
printf '[antigravity] calculator project: %s\n' "$CALC_ROOT"
