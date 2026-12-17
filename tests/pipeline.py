"""Pipeline regression tests, isolated from production credentials and services."""

import runpy
import sys
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

checks = runpy.run_path("scripts/pipeline/check.py")
select = checks["select"]


sys.path.insert(0, str(Path("scripts/pipeline").resolve()))
promotion = runpy.run_path("scripts/pipeline/promote.py")


coordinator = runpy.run_path("scripts/pipeline/release.py")


class Coordinator(unittest.TestCase):
    def test_version(self):
        for kind, v in {"major": "3.0.0", "minor": "2.4.0", "patch": "2.3.2"}.items():
            self.assertEqual(coordinator["bump"]("2.3.1", kind), v)

    def test_expired(self):
        seal = coordinator["seal"]
        with (
            patch.dict(
                seal.__globals__,
                api=lambda *a: {"artifacts": [{"name": "seal", "expired": True}]},
            ),
            self.assertRaisesRegex(ValueError, "expired"),
        ):
            seal("42", "a" * 40, "2.3.2")


class Delivery(unittest.TestCase):
    def test_remote_annotated_tag(self):
        resolve = promotion["tagged_commit"]
        obj = {"type": "tag", "sha": "annotation"}
        annotation = {
            "tag": "v1.0.0",
            "message": "1. 实测\n",
            "object": {"type": "commit", "sha": "abc"},
        }
        replies = {
            "git/ref/tags/v1.0.0": {"object": obj},
            "git/tags/annotation": annotation,
        }
        with patch.dict(resolve.__globals__, api=replies.__getitem__):
            self.assertEqual(resolve("v1.0.0", "1. 实测"), "abc")
            with self.assertRaises(ValueError):
                resolve("v1.0.0", "1. 不一致")
            obj["type"] = "commit"
            with self.assertRaises(ValueError):
                resolve("v1.0.0", "1. 实测")

    def test_partial_and_conflicting_upload(self):
        with tempfile.TemporaryDirectory() as tmp:
            f = Path(tmp) / "one"
            f.write_text("test")
            files = {"one": f, "two": f}
            asset = {
                "name": "one",
                "digest": "sha256:" + promotion["digest"](f),
                "state": "uploaded",
            }
            item = {"body": "1. 更新", "prerelease": False, "assets": [asset]}
            self.assertEqual(
                promotion["pending"](item, item["body"], files), {"two": f}
            )
            asset["digest"] = "wrong"
            with self.assertRaises(ValueError):
                promotion["pending"](item, item["body"], files)

    def test_candidate_identity(self):
        run = {
            "event": "push",
            "path": ".github/workflows/candidate.yml",
            "head_repository": {"full_name": "owner/project"},
            "head_sha": "a",
            "head_branch": "release/1.0.0",
        }
        find = promotion["candidate"]
        with patch.dict(find.__globals__, api=lambda *args: {"workflow_runs": [run]}):
            self.assertIs(find("owner/project", "a", "1.0.0"), run)
            for key in ("event", "path", "head_repository", "head_sha", "head_branch"):
                with patch.dict(
                    run,
                    {
                        key: {"full_name": "fork/proj"}
                        if key == "head_repository"
                        else "other"
                    },
                ):
                    self.assertIsNone(find("owner/project", "a", "1.0.0"))


class Notes(unittest.TestCase):
    def test_flexible_count(self):
        validate = runpy.run_path("scripts/pipeline/notes.py")["validate"]
        for n in [1, 3, 4, 7, 12]:
            text = "".join(f"{i}. 更新说明 {i}\n" for i in range(1, n + 1))
            self.assertEqual(validate(text), text)
        for bad in [
            "",
            "1.   ",
            "2. 一项",
            "1. 甲\n3. 乙",
            "1. 甲\n1. 乙",
            "1. 甲\n\n",
        ]:
            with self.assertRaises(ValueError):
                validate(bad)


class Selection(unittest.TestCase):
    def test_docs(self):
        self.assertEqual(select(["README.md", "docs/installation.md"]), set())

    def test_combined(self):
        self.assertEqual(
            select(["apps/web/src/main.tsx", "apps/bff/main.mts", "deploy/checks.sh"]),
            {"build", "core", "browser", "deploy"},
        )

    def test_incremental(self):
        fix = ["apps/bff/compat.mts", "apps/bff/native.mts", "tests/core.mjs"]
        self.assertEqual(select(fix), {"build", "core"})
        for path in checks["CORE_PATHS"]:
            self.assertEqual(select([path]), {"build", "core"})
        for path in ("tests/modes.mjs", "tests/network-browser.mjs"):
            self.assertEqual(select([path]), {"build", "browser"})
        self.assertEqual(select(["packages/protocol/src/types.mts"]), {"build", "browser", "core"})
        self.assertEqual(select(fix + ["tests/container-release.sh"]),
                         {"build", "core", "deploy", "docker"})
        self.assertEqual(select(fix + ["tests/unknown.xyz"]), checks["ALL"])

    def test_expansion(self):
        for name in ("package.json", "pnpm-lock.yaml", "unknown"):
            self.assertEqual(select([name]), checks["ALL"])
        self.assertIn("docker", select(["compose.release.yaml"]))
        self.assertIn("automation", select([".github/workflows/release.yml"]))


if __name__ == "__main__":
    unittest.main()
