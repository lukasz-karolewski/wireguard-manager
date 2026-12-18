"""Run with python3 -B bin/hooks/test.py. All mutations stay in a temporary repo."""

import json
import os
from pathlib import Path
import shutil
import subprocess as sp
import tempfile
import unittest

ROOT = Path(__file__).resolve().parents[2]


class Hooks(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.root = Path(tmp.name)
        shutil.copytree(ROOT / "bin/hooks", self.root / "bin/hooks")
        self.run_cmd("git", "init", "-q")
        self.run_cmd("bin/hooks/install.sh")
        self.run_cmd("git", "commit", "-q", "--allow-empty", "-m", "base")

    def run_cmd(self, *args, payload=None, ok=True):
        result = sp.run(
            args,
            cwd=self.root,
            text=True,
            input=payload,
            capture_output=True,
            env={
                **{k: v for k, v in os.environ.items() if not k.startswith("GIT_")},
                "GIT_AUTHOR_NAME": "Test",
                "GIT_COMMITTER_NAME": "Test",
                "GIT_AUTHOR_EMAIL": "test@example.org",
                "GIT_COMMITTER_EMAIL": "test@example.org",
            },
        )
        self.assertEqual(result.returncode == 0, ok, result.stderr)
        return result

    def agent(self, event, command="", ok=True, **kwargs):
        payload = dict(
            session_id="test",
            cwd=str(self.root),
            hook_event_name=event,
            tool_input={"command": command},
            **kwargs,
        )
        return self.run_cmd(
            "python3", "-B", "bin/hooks/agent.py", payload=json.dumps(payload), ok=ok
        )

    def test_index(self):
        f = self.root / "a test.sh"
        f.write_text("if then\n")
        self.run_cmd("git", "add", f.name)
        f.write_text("echo good\n")
        self.run_cmd("git", "commit", "-m", "invalid", ok=False)
        self.assertEqual(f.read_text(), "echo good\n")
        self.run_cmd("git", "add", f.name)
        f.write_text("if then\n")
        self.run_cmd("git", "commit", "-m", "valid")
        self.assertEqual(f.read_text(), "if then\n")

    def test_keys_and_links(self):
        for name in (".env.local", "key.txt", "link"):
            p = self.root / name
            if name == "link":
                p.symlink_to("/does/not/exist")
            else:
                p.write_text("ghp_" + "x" * 32 if name == "key.txt" else "SECRET=value")
            self.run_cmd("git", "add", "-f", name)
            self.run_cmd("bin/hooks/pre-commit", ok=False)
            self.run_cmd("git", "rm", "--cached", name)

    def test_agent(self):
        self.agent("PreToolUse", "git push origin HEAD:main")
        for cmd in (
            "git commit -n",
            "git commit -nm test",
            "git push -fu",
            "git push --no-verify",
            "git reset --hard",
            "git -c core.hooksPath=/dev/null commit",
        ):
            self.assertEqual(self.agent("PreToolUse", cmd, ok=False).returncode, 2)
        self.agent("UserPromptSubmit")
        self.agent("Stop")
        (self.root / "bad.sh").write_text("if then\n")
        self.assertEqual(self.agent("Stop", ok=False).returncode, 2)
        self.agent("Stop", stop_hook_active=True)

    def test_push_ref(self):
        sha = self.run_cmd("git", "rev-parse", "HEAD").stdout.strip()
        # Tags and deletions do not deploy branch contents.
        self.run_cmd(
            "bin/hooks/pre-push",
            payload=f"refs/tags/v1 {sha} refs/tags/v1 {'0' * 40}\n",
        )
        self.run_cmd(
            "bin/hooks/pre-push",
            payload=f"HEAD {'1' * 40} refs/heads/main {sha}\n",
            ok=False,
        )

    def test_patch(self):
        (self.root / "example.sh").write_text("if then\n")
        self.agent(
            "PostToolUse",
            "*** Begin Patch\n*** Update File: example.sh\n*** End Patch",
            ok=False,
        )
        self.run_cmd("git", "add", "example.sh")
        self.agent(
            "PostToolUse", "*** Begin Patch\n*** Update File: example.sh\n*** End Patch"
        )

    def test_partial_biome(self):
        binary = (
            ROOT
            / ("web" if (ROOT / "web/package.json").exists() else ".")
            / "node_modules/.bin/biome"
        )
        if not binary.is_file():
            self.skipTest("Biome is not installed in this environment")
        (self.root / "node_modules").symlink_to(
            binary.parents[1], target_is_directory=True
        )
        (self.root / "biome.json").write_text("{}\n")
        f = self.root / "unsafe.ts"
        f.write_text("export const broken = ;\n")
        self.run_cmd("git", "add", "unsafe.ts", "biome.json")
        f.write_text("export const good = 1;\n")
        result = self.run_cmd("bin/hooks/pre-commit", ok=False)
        self.assertIn("unsafe.ts", result.stderr)
        self.run_cmd("git", "add", "unsafe.ts")
        self.run_cmd("bin/hooks/pre-commit")

    def test_mirrored(self):
        def hooks(p):
            return json.loads((ROOT / p).read_text())["hooks"]

        self.assertEqual(hooks(".claude/settings.json"), hooks(".codex/hooks.json"))


if __name__ == "__main__":
    unittest.main()
