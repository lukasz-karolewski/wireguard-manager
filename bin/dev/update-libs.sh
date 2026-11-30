#!/bin/bash

# Update all project dependencies
set -e

WORKSPACE_ROOT="${WORKSPACE_ROOT:-$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)}"

cd "$WORKSPACE_ROOT"

(
    npm update
) &
APP_PID=$!

(
    npx skills update
) &
SKILLS_PID=$!

echo "Waiting for updates to complete..."
wait $APP_PID && echo "✓ App dependencies updated"
wait $SKILLS_PID && echo "✓ Skills updated"

echo "Migrating biome config..."
(cd "$WORKSPACE_ROOT" && npx biome migrate --write) && echo "✓ Biome migrated"
