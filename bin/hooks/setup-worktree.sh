#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/../.."
npm ci
DATABASE_URL=file:./ci.db node_modules/.bin/prisma generate
bin/hooks/install.sh
