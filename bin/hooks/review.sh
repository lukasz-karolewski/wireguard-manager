#!/usr/bin/env bash
# Prepare a hand-off without sending repository contents to another service.
set -euo pipefail
cd "$(dirname "$0")/../.."
base=$(git rev-parse --verify --end-of-options "${1:-HEAD^}^{commit}")
head=$(git rev-parse HEAD)
echo "Ask the other agent (Claude Fable for Codex changes, Codex for Claude changes) to review:"
echo "Review $base..$head read-only. Inspect the diff and relevant tests. Report only concrete regressions with file, line, impact and reproduction. Check tenant isolation, money precision, permissions, migration compatibility and deployment order. Flag weakened tests or gates. Do not edit, push or publish."
git diff --stat "$base" "$head"
