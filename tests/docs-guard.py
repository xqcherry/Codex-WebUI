"""Exercise the real CLI against disposable copies; never edit the checkout."""

import os
import re
import shutil
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
CHECK = ROOT / ".agents/skills/codex-webui-docs/scripts/check.py"


class DocsGuard(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.root = Path(temp.name)
        for pattern in (
            "README*.md",
            "CHANGELOG.md",
            ".github/releases/*.md",
            "LICENSE",
            "docs/*.md",
            "docs/release.svg",
            "docs/screenshots/workflow.gif",
            "package.json",
            "compose*.yaml",
            "deploy/START.md",
            "deploy/*.sh",
            "apps/web/src/release-scope.ts",
            "apps/bff/main.mts",
            ".github/workflows/*.yml",
            "scripts/pipeline/bundle.py",
        ):
            for src in ROOT.glob(pattern):
                dst = self.root / src.relative_to(ROOT)
                dst.parent.mkdir(parents=True, exist_ok=True)
                shutil.copyfile(src, dst)
        for src in (ROOT / "docs/screenshots").glob("*.png"):
            dst = self.root / src.relative_to(ROOT)
            dst.parent.mkdir(parents=True, exist_ok=True)
            dst.touch()

    def check(self, *args, error=None):
        result = subprocess.run(
            [sys.executable, CHECK, *args],
            cwd=self.root,
            env={k: v for k, v in os.environ.items() if not k.startswith("GIT_")},
            capture_output=True,
            check=False,
            text=True,
        )
        self.assertEqual(result.returncode, int(error is not None), result.stderr)
        if error:
            self.assertIn(error, result.stderr)
        return result.stderr

    def test_drift(self):
        count = re.search(r"\d+ slash commands", (self.root / "README.md").read_text())[
            0
        ]
        default = re.search(
            r"PORT \|\| \d+", (self.root / "apps/bff/main.mts").read_text()
        )[0]
        for name, original, changed, reason in (
            ("README.md", count, "0 slash commands", "slash commands"),
            ("docs/release.svg", ">v", ">v999.", "release badge version mismatch"),
            ("README.zh-CN.md", "x64 或 ARM64", "x64", "Linux x64 and ARM64"),
            ("docs/commands.en.md", "`/new`", "`/other`", "missing ['new']"),
            ("docs/features.md", "features.en.md", "overview.en.md", "language switch"),
            ("README.md", "docs/features.en.md", "docs/features.md", "wrong language"),
            ("package.json", "pnpm@", "pnpm@999.", "pnpm version differs"),
            ("README.md", "#headless-server", "#missing", "broken anchor"),
            (
                "docs/installation.md",
                "install-codex-webui.sh --server",
                "install-codex-webui.sh --oops",
                "unknown installer option",
            ),
            ("apps/bff/main.mts", default, "PORT || 0", "default port"),
            (
                "deploy/install.sh",
                "-linux-$arch",
                "-linux-x64",
                "architecture-specific",
            ),
            (
                "compose.release.yaml",
                "/codex-webui:",
                "/codex-webui:99.",
                "compose.release.yaml",
            ),
            (
                ".github/workflows/candidate.yml",
                "arch: arm64",
                "arch: x64",
                "build matrix",
            ),
            (
                "scripts/pipeline/bundle.py",
                '"amd64", "arm64"',
                '"amd64",',
                "publish needs",
            ),
            (
                "apps/web/src/release-scope.ts",
                '"project",',
                '"project", "extra",',
                "missing ['extra']",
            ),
        ):
            with self.subTest(name=name):
                path = self.root / name
                old = path.read_text()
                self.assertIn(original, old)
                path.write_text(old.replace(original, changed, 1))
                try:
                    self.check(error=reason)
                finally:
                    path.write_text(old)

    def test_missing_files(self):
        (self.root / "docs/screenshots/workspace.png").unlink()
        self.check(error="broken link")
        (self.root / "docs/docker.en.md").unlink()
        self.check(error="missing published document")

    def test_package(self):
        dest = self.root / "package"
        shutil.copytree(self.root / "docs", dest / "docs")
        for name in ("README.md", "README.zh-CN.md", "CHANGELOG.md", "deploy/START.md"):
            shutil.copy(self.root / name, dest)
        self.check("--package", dest)
        (dest / "CHANGELOG.md").write_text("Stale\n")
        self.check("--package", dest, error="CHANGELOG.md: missing or stale in package")
        shutil.copy(self.root / "CHANGELOG.md", dest)
        (dest / "docs/docker.en.md").unlink()
        self.check("--package", dest, error="missing or stale in package")

    def test_english_changelog(self):
        note = next((self.root / ".github/releases").glob("v*.md"))
        note.write_text("- Fix the session list.\n")
        self.check(error="CHANGELOG.md: out of sync")
        note.write_text("- 修复会话列表。\n")
        self.check(error="write release notes in English")
        (self.root / "CHANGELOG.md").unlink()
        self.check(error="CHANGELOG.md: missing published document")

    def test_index_and_worktree(self):
        def git(*args):
            subprocess.run(
                ["git", *args],
                cwd=self.root,
                check=True,
                env={k: v for k, v in os.environ.items() if not k.startswith("GIT_")},
            )

        git("init", "-q")
        git("add", "-f", ".")
        note = next((self.root / ".github/releases").glob("v*.md"))
        original = note.read_text()
        note.write_text("- Change the session list.\n")
        self.check(error="CHANGELOG.md: out of sync")
        self.check("--staged")
        git("add", str(note))
        note.write_text(original)
        self.check()
        self.check("--staged", error="CHANGELOG.md: out of sync")
        git("add", str(note))
        path = self.root / "docs/docker.md"
        old = path.read_text()
        path.write_text(
            old.replace("docker compose pull", "docker compose pull --quiet")
        )
        self.assertIn("shell examples differ", self.check())
        self.assertEqual("", self.check("--staged"))
        path.unlink()
        git("add", "-u")
        path.write_text(old)
        self.check("--staged", error="missing published document")
        self.check()

    def test_dev_only_and_internal_changes(self):
        path = self.root / "apps/web/src/release-scope.ts"
        path.write_text(
            path.read_text().replace("showDeferred = false", "showDeferred = true")
            + '\nconst devOnly = ["future"];\n'
        )
        self.assertEqual("", self.check())


if __name__ == "__main__":
    unittest.main()
