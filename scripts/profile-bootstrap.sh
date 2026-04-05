#!/usr/bin/env bash

set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
PROJECT_ROOT="$(dirname "$SCRIPT_DIR")"
MANIFEST="$PROJECT_ROOT/profile/antigravity-profile.json"
APPLY=0
OPEN_WORKSPACE=0
USER_DATA_DIR=""
EXTENSIONS_DIR=""

usage() {
  cat <<'EOF'
Antigravity VS Code profile bootstrap

Usage:
  profile-bootstrap.sh [--apply] [--open] [--user-data-dir DIR] [--extensions-dir DIR]

Default mode is dry-run.
EOF
}

while [[ $# -gt 0 ]]; do
  case "$1" in
    --apply|--yes)
      APPLY=1
      ;;
    --open)
      OPEN_WORKSPACE=1
      ;;
    --user-data-dir)
      shift
      USER_DATA_DIR="${1:?missing user-data-dir}"
      ;;
    --extensions-dir)
      shift
      EXTENSIONS_DIR="${1:?missing extensions-dir}"
      ;;
    --dry-run)
      APPLY=0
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

if ! command -v code >/dev/null 2>&1; then
  echo "VS Code CLI 'code' not found" >&2
  exit 1
fi

if [[ ! -f "$MANIFEST" ]]; then
  echo "Missing profile manifest: $MANIFEST" >&2
  exit 1
fi

PROFILE_NAME=$(node -e "const fs=require('fs'); const data=JSON.parse(fs.readFileSync(process.argv[1],'utf8')); process.stdout.write(data.name);" "$MANIFEST")
WORKSPACE_PATH=$(node -e "const fs=require('fs'); const data=JSON.parse(fs.readFileSync(process.argv[1],'utf8')); process.stdout.write(data.workspace);" "$MANIFEST")
mapfile -t EXTENSIONS < <(node -e "const fs=require('fs'); const data=JSON.parse(fs.readFileSync(process.argv[1],'utf8')); for (const ext of data.extensions) console.log(ext);" "$MANIFEST")

COMMON_ARGS=(--profile "$PROFILE_NAME")
if [[ -n "$USER_DATA_DIR" ]]; then
  COMMON_ARGS+=(--user-data-dir "$USER_DATA_DIR")
fi
if [[ -n "$EXTENSIONS_DIR" ]]; then
  COMMON_ARGS+=(--extensions-dir "$EXTENSIONS_DIR")
fi

printf '[antigravity] Profile: %s\n' "$PROFILE_NAME"
printf '[antigravity] Workspace: %s\n' "$WORKSPACE_PATH"

if [[ $APPLY -eq 1 ]]; then
  # Ensure the named profile exists before extension installation.
  code --profile "$PROFILE_NAME" --new-window "$WORKSPACE_PATH" >/dev/null 2>&1 || true
  sleep 1
fi

for ext in "${EXTENSIONS[@]}"; do
  printf '[antigravity] %s extension %s\n' "$([[ $APPLY -eq 1 ]] && echo installing || echo would-install)" "$ext"
  if [[ $APPLY -eq 1 ]]; then
    code "${COMMON_ARGS[@]}" --install-extension "$ext" --force
  fi
done

if [[ $OPEN_WORKSPACE -eq 1 ]]; then
  printf '[antigravity] %s workspace with profile %s\n' "$([[ $APPLY -eq 1 ]] && echo opening || echo would-open)" "$PROFILE_NAME"
  if [[ $APPLY -eq 1 ]]; then
    code "${COMMON_ARGS[@]}" --reuse-window "$WORKSPACE_PATH"
  fi
fi
