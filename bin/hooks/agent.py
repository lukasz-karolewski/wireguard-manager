"""Adapters for Claude Code and Codex. Only explicit file edits may be rewritten."""

import hashlib
import json
import os
from pathlib import Path
import re
import shlex
import subprocess as sp
import sys
from checks import ROOT, check_files, dirty, eligible, git, paths

data = json.load(sys.stdin)
event = data["hook_event_name"]
tool = data.get("tool_input") or {}
command = tool.get("command", "")
if isinstance(command, list):
    command = " ".join(command)


def deny(reason):
    print(reason, file=sys.stderr)
    sys.exit(2)


def guard():
    # Catch common unsafe invocations. Git and CI enforce the actual checks.
    for segment in re.split(r"[;&|\n]+", command):
        try:
            words = shlex.split(segment)
        except ValueError:
            words = segment.split()
        words = [os.path.basename(w) if w.endswith("/git") else w for w in words]
        if "git" in words:
            args = words[words.index("git") + 1 :]
            if any(a.lower().split("=")[0] == "core.hookspath" for a in args) and not {
                "--get",
                "--show-origin",
                "--get-all",
            }.intersection(args):
                deny("Use bin/hooks/install.sh to configure repository hooks.")
            if ("commit" in args or "push" in args) and (
                any(a.startswith("--no-v") for a in args)
                or ("commit" in args and any(re.match("^-[a-zA-Z]*n", a) for a in args))
            ):
                deny(
                    "Run verification and fix its diagnostics instead of skipping hooks."
                )
            if "push" in args and any(
                re.match("^-[a-zA-Z]*f", a) or a.startswith(("--for", "+", "--mirror"))
                for a in args
            ):
                deny("Use a fast-forward push. Review history rewrites separately.")
            if ("reset" in args and "--hard" in args) or (
                "clean" in args
                and any(re.match(r"^-[a-z]*f", w) or w == "--force" for w in args)
            ):
                deny(
                    "Destructive Git cleanup needs manual confirmation outside the agent."
                )
        if re.search(
            r"\b(?:prisma\s+(?:migrate\s+reset|db\s+push\s+.*--force-reset)|manage\.py\s+flush|(?:npm|pnpm)\s+publish|gh\s+release\s+create)\b",
            segment,
        ):
            deny(
                "Destructive database operations and publishing require a separate manual step."
            )


def snapshot():
    return {
        str(p): hashlib.sha256(p.read_bytes()).hexdigest()
        for p in dirty()
        if eligible(p) and p.is_file() and p.resolve() == ROOT / p
    }


def edited():
    names = (
        [tool.get("file_path")]
        if tool.get("file_path")
        else re.findall(
            r"^\*\*\* (?:Add File|Update File|Move to): (.+)$", command, re.M
        )
    )
    staged = set(paths("diff", "--cached", "--name-only"))
    modified = dirty()
    for name in names:
        p = Path(os.path.abspath(Path(data.get("cwd", ROOT)) / name))
        if p.is_relative_to(ROOT) and p.resolve() == p:
            rel = p.relative_to(ROOT)
            if rel not in staged and rel in modified and eligible(rel):
                yield rel


def main():
    if event == "PreToolUse":
        if data.get("tool_name") != "apply_patch":
            guard()
        return
    session = hashlib.sha256(data["session_id"].encode()).hexdigest()
    state = Path(
        os.fsdecode(git("rev-parse", "--git-path", "verify-" + session)).strip()
    )
    if event == "SessionEnd":
        state.unlink(missing_ok=True)
        return
    if event == "UserPromptSubmit":
        if not data.get("stop_hook_active"):
            before = snapshot()
            if state.exists():
                for path in json.loads(state.read_text()).get("failed", []):
                    before.pop(path, None)
            state.write_text(json.dumps({"before": before, "tries": 0}))
        return
    if event == "PostToolUse":
        check_files(set(edited()), fix=True)
        return
    if event != "Stop" or not state.exists():
        return
    previous = json.loads(state.read_text())
    now = snapshot()
    changes = [Path(p) for p in now if now[p] != previous["before"].get(p)]
    if not changes or previous.get("passed") == now:
        return
    try:
        check_files(changes)
    except (sp.CalledProcessError, SystemExit, SyntaxError, ValueError) as error:
        previous["failed"] = list(map(str, changes))
        previous["tries"] += 1
        state.write_text(json.dumps(previous))
        if data.get("stop_hook_active") or previous["tries"] >= 2:
            print(
                json.dumps(
                    {
                        "systemMessage": "Verification still failing. See diagnostics before pushing."
                    }
                ),
                file=sys.__stdout__,
                flush=True,
            )
            return
        deny(
            f"Check failed ({error}). Fix the diagnostics and rerun bin/hooks/check.sh --changed."
        )
    previous.pop("failed", None)
    previous["passed"] = now
    state.write_text(json.dumps(previous))


if __name__ == "__main__":
    # stdout is reserved for the hook protocol, including output from children.
    output = os.dup(1)
    os.dup2(2, 1)
    sys.__stdout__ = os.fdopen(output, "w")
    try:
        main()
    except (sp.CalledProcessError, SystemExit, SyntaxError, ValueError) as error:
        if event in ("UserPromptSubmit", "SessionEnd"):
            print(f"Could not track changes: {error}", file=sys.stderr)
            sys.exit(0)
        if isinstance(error, SystemExit) and error.code == 2:
            raise
        deny(str(error))
