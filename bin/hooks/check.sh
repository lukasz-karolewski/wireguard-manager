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
  export DATABASE_URL=postgresql://ci:ci@localhost:5432/ci
  export NEXT_PUBLIC_SITE_URL=http://localhost:3000 BETTER_AUTH_URL=http://localhost:3000
  if [[ -f prisma.docker.config.mjs ]]; then export DATABASE_URL=file:./ci.db; fi
fi
if [[ -f prisma/schema.prisma ]]; then
  node_modules/.bin/prisma validate
  node_modules/.bin/prisma generate
fi
if [[ -f biome.json ]]; then node_modules/.bin/biome check .; fi
if [[ -f tsconfig.json ]]; then
  if [[ -x node_modules/.bin/next ]]; then node_modules/.bin/next typegen; fi
  node_modules/.bin/tsc --noEmit
fi
if [[ "$mode" == --deploy ]]; then exit 0; fi
if [[ -f package-lock.json ]]; then pm=npm; else pm=pnpm; fi
if grep -q '"vitest":' package.json; then
  [[ -x node_modules/.bin/vitest ]] || { echo 'Missing Vitest. Run bin/hooks/setup-worktree.sh.' >&2; exit 1; }
  if [[ "$mode" == --full || -f manifest.json ]]; then
    node_modules/.bin/vitest run
  elif (( $# )); then
    tests=()
    for path in "$@"; do
      if [[ -f "$path" && "$path" =~ \.(tsx?|jsx?|mjs|mts)$ ]]; then tests+=("./$path"); fi
    done
    if (( ${#tests[@]} )); then
      node_modules/.bin/vitest related --run --passWithNoTests "${tests[@]}"
    fi
  fi
fi
if [[ "$mode" == --full ]]; then
  if [[ -f manifest.json ]]; then npm run build:bundle
  else "$pm" run build
  fi
  if [[ -f tests/smoke.test.mjs ]]; then
    TEST_PORT=${TEST_PORT:-$(( 10000 + $(pwd | cksum | cut -d' ' -f1) % 40000 ))} "$pm" test
  fi
fi
