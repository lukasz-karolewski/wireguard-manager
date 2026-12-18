"""Shared, offline file checks for Git, Claude Code and Codex (Python 3.10+)."""

import json
import os
from pathlib import Path
import re
import shutil
import subprocess as sp
import sys
import tempfile

ROOT = Path(__file__).resolve().parents[2]
os.chdir(ROOT)
MONO = (ROOT / "web/package.json").is_file()
JS = {
    ".js",
    ".jsx",
    ".mjs",
    ".cjs",
    ".ts",
    ".tsx",
    ".mts",
    ".cts",
    ".json",
    ".jsonc",
    ".css",
    ".svg",
    ".yaml",
    ".yml",
}
PRIVATE = re.compile(
    rb"-----BEGIN (?:[A-Z0-9 ]+ )?PRIVATE KEY-----|(?:gh[pousr]_|github_pat_|sk_live_|rk_live_|sk-proj-|xox[baprs]-)[A-Za-z0-9_-]{24,}|AKIA[A-Z0-9]{16}"
)
RISK = re.compile(
    r"(^|/)(auth|billing|payments?|stripe|ledger|permissions?|migrations?|infrastructure|cfn|\.github/workflows|bin/hooks)(/|\.|$)|schema\.prisma$|vercel-build|docker-compose",
    re.I,
)


def git(*args, data=None):
    return sp.check_output(["git", *args], input=data)


def paths(*args):
    return [Path(os.fsdecode(p)) for p in git(*args, "-z").split(b"\0") if p]


def dirty():
    return (
        set(paths("diff", "HEAD", "--name-only", "--diff-filter=ACMRT"))
        | set(paths("diff", "--cached", "--name-only", "--diff-filter=ACMRT"))
        | set(paths("ls-files", "--others", "--exclude-standard"))
    )


def eligible(p):
    return (
        not p.is_absolute()
        and ".." not in p.parts
        and not {
            ".git",
            ".next",
            "node_modules",
            ".venv",
            "generated",
            "dist",
            "coverage",
        }.intersection(p.parts)
        and not str(p).startswith(
            (".agents/skills/", ".claude/skills/", "plugin-submission/claude/")
        )
        and p.name not in ("pnpm-lock.yaml", "package-lock.json", "skills-lock.json")
        and (
            p.suffix in JS
            or p.suffix in (".py", ".sh")
            or str(p).startswith("bin/hooks/")
        )
    )


def node_env():
    # Desktop hooks may run without the shell startup files that load NVM.
    if shutil.which("node"):
        return None
    nvm = Path(os.environ.get("NVM_DIR") or Path.home() / ".nvm") / "nvm.sh"
    if nvm.is_file():
        node = sp.check_output(
            ["bash", "-c", 'source "$1" --no-use && nvm which default', "bash", str(nvm)],
            text=True,
        ).strip()
        path = os.environ.get("PATH", os.defpath)
        return {**os.environ, "PATH": f"{Path(node).parent}{os.pathsep}{path}"}
    raise SystemExit("Node.js is missing from the hook PATH. Install Node or configure NVM.")


def run(cmd, cwd):
    if not Path(cmd[0]).is_file() and "/" in str(cmd[0]):
        raise SystemExit(f"Missing {cmd[0]}. Run bin/hooks/setup-worktree.sh first.")
    env = node_env() if Path(cmd[0]).name in ("node", "biome") else None
    sp.run(cmd, cwd=cwd, check=True, env=env)


def check_files(files, base=ROOT, fix=False):
    groups = {}
    for p in sorted(files):
        if (
            not eligible(p)
            or not (base / p).is_file()
            or (base / p).resolve() != base / p
        ):
            continue
        if p.suffix == ".sh" or p.name in ("pre-commit", "pre-push"):
            run(["bash", "-n", "./" + str(p)], base)
        elif p.suffix == ".py":
            compile((base / p).read_bytes(), str(p), "exec")
            if MONO and p.parts[0] in ("django", "ml", "lambda"):
                pkg = Path(
                    "lambda/statement_parser" if p.parts[0] == "lambda" else p.parts[0]
                )
                if p.is_relative_to(pkg):
                    groups.setdefault(("ruff", pkg), []).append(
                        "./" + str(p.relative_to(pkg))
                    )
        elif p.suffix in JS:
            pkg = (
                Path(p.parts[0])
                if MONO and p.parts[0] in ("web", "ws_server")
                else Path(".")
            )
            if (base / pkg / "biome.json").exists():
                groups.setdefault(("biome", pkg), []).append(
                    "./" + str(p.relative_to(pkg))
                )
            elif p.suffix in (".mjs", ".cjs"):
                run(["node", "--check", "./" + str(p)], base)
            elif p.suffix == ".json":
                json.loads((base / p).read_bytes())
    for (tool, pkg), names in groups.items():
        if tool == "biome":
            binary = (
                ROOT
                / ("web" if MONO and pkg == Path(".") else pkg)
                / "node_modules/.bin/biome"
            )
            run(
                [
                    binary,
                    "check",
                    "--no-errors-on-unmatched",
                    *(["--write"] if fix else []),
                    "--",
                    *names,
                ],
                base / pkg,
            )
        else:
            binary = ROOT / ("ml" if pkg == Path("ml") else "django") / ".venv/bin/ruff"
            run(
                [
                    binary,
                    "check",
                    "--no-cache",
                    *(["--fix"] if fix else []),
                    "--",
                    *names,
                ],
                base / pkg,
            )
            run(
                [
                    binary,
                    "format",
                    "--no-cache",
                    *([] if fix else ["--check"]),
                    "--",
                    *names,
                ],
                base / pkg,
            )


def staged(ci=False):
    base_ref = []
    if ci:
        ref = os.getenv("BASE_SHA", "")
        if not ref.strip("0"):
            ref = "HEAD^"
        base_ref = [
            git("rev-parse", "--verify", "--end-of-options", ref + "^{commit}").strip()
        ]
    sp.run(["git", "diff", "--cached", "--check", *base_ref], check=True)
    files = paths("diff", "--cached", "--name-only", "--diff-filter=ACMRT", *base_ref)
    if not files:
        return
    if Path("prisma/schema.prisma") in files and not any(
        p.match("prisma/migrations/*/migration.sql") for p in files
    ):
        print(
            "Prisma schema changed without a migration. Verify whether a database change is required.",
            file=sys.stderr,
        )
    # Read index blobs, including partial commits. Never stash or re-stage user edits.
    index = {}
    for row in git("ls-files", "--stage", "-z").split(b"\0"):
        if row:
            meta, name = row.split(b"\t", 1)
            mode, oid, stage = meta.split()
            index[Path(os.fsdecode(name))] = (mode, oid)
    with tempfile.TemporaryDirectory(prefix="staged-") as directory:
        base = Path(directory).resolve()
        configs = {
            p
            for p in index
            if p.name
            in (
                ".gitignore",
                ".editorconfig",
                "biome.json",
                "biome.jsonc",
                "pyproject.toml",
                "ruff.toml",
                ".ruff.toml",
                "tsconfig.json",
                "package.json",
            )
            or p.suffix == ".grit"
            or str(p) in ("web/src/styles/main.css", "src/app/styles.css")
        }
        for p in set(files) | configs:
            mode, oid = index[p]
            if mode == b"160000":
                continue
            contents = git("cat-file", "blob", oid)
            if mode == b"120000":
                if p in files and contents.startswith(b"/"):
                    raise SystemExit(
                        f"{p}: absolute symlink cannot travel between worktrees"
                    )
                continue
            if p in files:
                if (
                    (
                        re.match(r"^\.env(?:\.|$)", p.name)
                        and not p.name.endswith((".example", ".sample", ".template"))
                    )
                    or p.name in ("id_rsa", "id_ed25519", "credentials.json")
                    or p.suffix in (".key", ".p12", ".pfx")
                ):
                    raise SystemExit(f"{p}: refusing to commit a credentials file")
                if b"\0" not in contents and PRIVATE.search(contents):
                    raise SystemExit(
                        f"{p}: possible private key or token. Remove it before committing."
                    )
            if p in configs or eligible(p):
                (base / p).parent.mkdir(parents=True, exist_ok=True)
                (base / p).write_bytes(contents)
        if ci:
            # Full project linters run separately after dependencies are installed.
            files = [
                p
                for p in files
                if p.suffix == ".sh"
                or (p.suffix == ".py" and p.parts[:2] == ("bin", "hooks"))
                or p.name in ("pre-commit", "pre-push")
            ]
        check_files(files, base)


def push():
    head = git("rev-parse", "HEAD").strip()
    changes = set()
    all_packages = False
    for line in sys.stdin.buffer:
        local, sha, remote, old = line.split()
        if not sha.strip(b"0") or not remote.startswith(b"refs/heads/"):
            continue
        if sha != head:
            raise SystemExit(
                "Push one checked-out branch at a time so checks cover its exact commit."
            )
        if remote in (
            b"refs/heads/main",
            b"refs/heads/master",
            b"refs/heads/dev",
        ) and old.strip(b"0"):
            if sp.call(["git", "merge-base", "--is-ancestor", old, sha]):
                raise SystemExit(
                    "Deployment branch must fast-forward. Fetch and reconcile first."
                )
        # A new branch has no remote base. Check all packages in that case.
        if (
            old.strip(b"0")
            and sp.call(["git", "cat-file", "-e", old], stderr=sp.DEVNULL) == 0
        ):
            changes.update(paths("diff", "--name-only", old, sha))
        else:
            all_packages = True
    if not changes and not all_packages:
        return

    def verify_head():
        if (
            git("rev-parse", "HEAD").strip() != head
            or git("status", "--porcelain", "--untracked-files=no")
            or any(
                eligible(p) for p in paths("ls-files", "--others", "--exclude-standard")
            )
        ):
            raise SystemExit(
                "Verification needs a clean checkout of the pushed commit. Use a separate worktree for unrelated edits."
            )

    verify_head()
    if any(RISK.search(str(p)) for p in changes):
        print(
            "Sensitive paths changed. Use bin/hooks/review.sh for an independent review.",
            file=sys.stderr,
        )
    manifests = {
        "package.json",
        "package-lock.json",
        "pnpm-lock.yaml",
        "pnpm-workspace.yaml",
    }
    if all_packages or any(p.name in manifests for p in changes):
        for pkg in [Path("web"), Path("ws_server")] if MONO else [Path(".")]:
            if not all_packages and not any(
                p.parent == pkg and p.name in manifests for p in changes
            ):
                continue
            if (pkg / "package-lock.json").exists():
                run(
                    [
                        "npm",
                        "ci",
                        "--dry-run",
                        "--ignore-scripts",
                        "--no-audit",
                        "--offline",
                        "--no-fund",
                    ],
                    pkg,
                )
            else:
                run(
                    [
                        "pnpm",
                        "install",
                        "--frozen-lockfile",
                        "--lockfile-only",
                        "--ignore-scripts",
                        "--offline",
                    ],
                    pkg,
                )
    if all_packages or sum(len(os.fsencode(p)) + 1 for p in changes) > 60000:
        changes.clear()
    sp.run(["bin/hooks/check.sh", "--fast", *sorted(changes)], check=True)
    verify_head()


if __name__ == "__main__":
    try:
        mode = sys.argv[1]
        if mode in ("commit", "ci"):
            staged(ci=mode == "ci")
        elif mode == "push":
            push()
        elif mode in ("--changed", "--fix"):
            changed = dirty()
            if mode == "--fix":
                changed.difference_update(paths("diff", "--cached", "--name-only"))
            check_files(changed, fix=mode == "--fix")
        else:
            raise SystemExit("Unknown check mode")
    except sp.CalledProcessError as error:
        sys.exit(error.returncode)
