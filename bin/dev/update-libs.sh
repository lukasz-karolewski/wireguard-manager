#!/usr/bin/env bash
set -euo pipefail
cd "${WORKSPACE_ROOT:-$(dirname "$0")/../..}"
npm update
node_modules/.bin/biome migrate --write
