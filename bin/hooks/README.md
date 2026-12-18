# Local verification

From a trusted checkout run `bin/hooks/setup-worktree.sh` once per worktree. It installs locked dependencies and enables the repository-relative Git hooks in this clone. For an already provisioned checkout use `bin/hooks/install.sh`. Check `git config --get core.hooksPath` and review the new project hook definitions in both clients. Use WSL Git with Python 3.10+, Node and the package manager on PATH. Codex requires trust in /hooks. Review these scripts before enabling them.

- `bin/hooks/check.sh --changed` checks working changes. `--fix` uses safe fixes and skips staged paths.
- `bin/hooks/check.sh --fast` runs local package checks. Pre-push passes the changed paths and requires the exact checked-out, clean commit. Fetch first when a deployment branch advances.
- `bin/hooks/check.sh --full` runs the heavier local suite. Browser and integration jobs may need additional services. CI remains authoritative.
- `python3 -B bin/hooks/test.py` exercises the adapters, partial commits, secret checks and loop protection in throwaway repositories.
- For changes to auth, money, deployment, permissions, schemas or the verification rules, run `bin/hooks/review.sh BASE` and hand the resulting prompt to the other agent in a fresh session. It sends nothing automatically. Resolve concrete findings before release.

The pre-commit hook checks staged blobs, even when a file has unstaged edits. It never writes to the index. Credential checks catch common patterns only. The agent adapters report unsafe shell commands, format explicitly edited files and check changes since the prompt before stopping. The first failed stop asks for correction. A continued turn can finish with diagnostics. Command matching is a convenience, not a security boundary. Keep real credentials out of development and use disposable databases for tests.
