# Local verification

Use Python 3.10+, Node and npm. Run `bin/hooks/setup-worktree.sh` in a fresh worktree or `bin/hooks/install.sh` if dependencies are installed. Confirm `git config --get core.hooksPath` prints `bin/hooks`.

- During development, run `bin/hooks/check.sh --changed` for quick feedback. Use `--fix` to apply safe fixes to unstaged files. It skips files with staged changes.
- Pre-commit checks staged content without rewriting the index or working tree. It catches common credential patterns. Keep real secrets out of development.
- Pre-push runs `bin/hooks/check.sh --fast` on the clean, checked-out commit. It checks Prisma, lint and types, then runs tests related to changed source files. With no paths, including on a new branch, it runs all tests.
- CI runs `python3 -B bin/hooks/test.py` in temporary repositories, checks the committed diff and runs `bin/hooks/check.sh --full` for all tests and a production build.

For authentication, permissions, schema, deployment or verification changes, run `bin/hooks/review.sh BASE` and give the prompt to an independent reviewer. Include the working diff for uncommitted changes. Resolve concrete findings before release.
