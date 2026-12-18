#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/../.."
command -v python3 >/dev/null
old=$(git config --get core.hooksPath || git rev-parse --git-path hooks)
if [[ "$old" != bin/hooks && -d "$old" ]]; then
  for entry in "$old"/*; do
    if [[ -x "$entry" && -f "$entry" && "$entry" != *.sample ]]; then
      echo "Existing hook: $entry. Integrate it before switching hooksPath." >&2
      exit 1
    fi
  done
fi
git config --local core.hooksPath bin/hooks
