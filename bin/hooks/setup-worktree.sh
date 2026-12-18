#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/../.."
if [[ -f .gitmodules ]]; then git submodule update --init --recursive; fi
if [[ -d web && -d ws_server ]]; then
  for d in web ws_server; do (cd "$d"; pnpm install --frozen-lockfile); done
  for d in . django lambda/statement_parser; do (cd "$d"; uv sync --frozen); done
  (cd ml; uv sync --frozen --extra cpu)
elif [[ -f package-lock.json ]]; then npm ci
else pnpm install --frozen-lockfile
fi
if [[ -f prisma/schema.prisma ]]; then
  export DATABASE_URL=postgresql://ci:ci@localhost:5432/ci
  if [[ -f prisma.docker.config.mjs ]]; then export DATABASE_URL=file:./ci.db; fi
  node_modules/.bin/prisma generate
fi
bin/hooks/install.sh
printf 'Ready. Run bin/hooks/check.sh --fast to verify this checkout.\n'
