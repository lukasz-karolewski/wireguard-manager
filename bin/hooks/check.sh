#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/../.."
mode=${1:---fast}
if (( $# )); then shift; fi
case "$mode" in
  --changed|--fix) exec python3 -B bin/hooks/checks.py "$mode" ;;
  --fast|--full|--deploy) ;;
  *) echo 'Usage: bin/hooks/check.sh [--changed|--fix|--fast|--full|--deploy]' >&2; exit 2 ;;
esac
if [[ "$mode" != --deploy ]]; then
  export SKIP_ENV_VALIDATION=true
  export DATABASE_URL=file:./ci.db
  export NEXT_PUBLIC_SITE_URL=http://localhost:3000 BETTER_AUTH_URL=http://localhost:3000
fi
node_modules/.bin/prisma validate
node_modules/.bin/prisma generate
node_modules/.bin/biome check .
node_modules/.bin/next typegen
node_modules/.bin/tsc --noEmit
if [[ "$mode" == --deploy ]]; then exit 0; fi

if [[ "$mode" == --full || $# == 0 ]]; then
  node_modules/.bin/vitest run
else
  tests=()
  for path in "$@"; do
    if [[ -f "$path" && "$path" =~ \.(tsx?|jsx?|mjs|mts)$ ]]; then tests+=("./$path"); fi
  done
  if (( ${#tests[@]} )); then
    node_modules/.bin/vitest related --run --passWithNoTests "${tests[@]}"
  fi
fi
if [[ "$mode" == --full ]]; then npm run build; fi
