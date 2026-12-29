"""Pipeline regression tests, isolated from production credentials and services."""

import runpy
import subprocess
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
    def test_release_reads(self):
        def response(code, delay=0):
            return subprocess.CompletedProcess(
                [],
                int(code != 200),
                f"HTTP/2.0 {code} Result\nRetry-After: {delay}\r\n\r\n[]",
                "sensitive error",
            )

        remote = promotion["Release"]("v1")
        with (
            patch(
                "subprocess.run",
                side_effect=[
                    ConnectionError(),
                    response(503),
                    response(429, 8),
                    response(200),
                ],
            ) as read,
            patch("time.sleep") as sleep,
        ):
            self.assertIsNone(remote.wait("lookup", optional=True))
            self.assertEqual([c.args[0] for c in sleep.call_args_list], [1, 2, 8])
            self.assertEqual(read.call_count, 4)
        for code in (401, 403, 404, 422):
            with (
                patch("subprocess.run", return_value=response(code)) as read,
                self.assertRaisesRegex(ValueError, f"HTTP {code}$"),
            ):
                remote.wait("lookup", optional=True)
            read.assert_called_once()
        with (
            patch("subprocess.run", return_value=response(429, 180)),
            patch("time.sleep") as sleep,
            self.assertRaisesRegex(TimeoutError, "waited 0s, HTTP 429"),
        ):
            remote.wait("lookup")
        sleep.assert_not_called()

    def test_pinned_release_conflicts(self):
        remote = promotion["Release"]("v1")
        remote.id = 42
        base = {"tag_name": "v1", "id": 42, "draft": True, "prerelease": False}
        for change in ({"id": 43}, {"tag_name": "v2"}, {"prerelease": True}):
            with (
                patch.dict(
                    remote.wait.__globals__,
                    read_release=unittest.mock.Mock(return_value=base | change),
                ),
                self.assertRaisesRegex(ValueError, "conflict"),
            ):
                remote.wait("assets")

    def test_asset_conflicts_override_pending(self):
        asset = {"name": "a", "state": "uploaded", "digest": "sha256:1"}
        starter = {"name": "b", "state": "starter"}
        files = {"a": "sha256:1", "b": "sha256:2"}
        for assets in (
            [asset, asset],
            [starter, dict(asset, name="extra")],
            [starter, dict(asset, digest="wrong")],
        ):
            with self.assertRaisesRegex(ValueError, "asset"):
                promotion["pending"](
                    {"body": "notes", "prerelease": False, "assets": assets},
                    "notes",
                    files,
                )

    def test_draft_visibility(self):
        remote = promotion["Release"]("v1")
        item = {"tag_name": "v1", "id": 42, "draft": True, "prerelease": False}
        with (
            patch.dict(
                remote.wait.__globals__,
                release=unittest.mock.Mock(side_effect=[None, None, item]),
            ),
            patch("time.sleep") as sleep,
        ):
            self.assertEqual(remote.wait("draft"), item)
            self.assertEqual(remote.id, 42)
            self.assertEqual([c.args[0] for c in sleep.call_args_list], [1, 2])

    def test_remote_annotated_tag(self):
        resolve = promotion["tagged_commit"]
        obj = {"type": "tag", "sha": "annotation"}
        annotation = {
            "tag": "v1.0.0",
            "message": "- Fix project search.\n",
            "object": {"type": "commit", "sha": "abc"},
        }
        replies = {
            "git/ref/tags/v1.0.0": {"object": obj},
            "git/tags/annotation": annotation,
        }
        with patch.dict(resolve.__globals__, api=replies.__getitem__):
            self.assertEqual(resolve("v1.0.0", "- Fix project search."), "abc")
            with self.assertRaises(ValueError):
                resolve("v1.0.0", "- Fix session search.")
            obj["type"] = "commit"
            with self.assertRaises(ValueError):
                resolve("v1.0.0", "- Fix project search.")

    def test_partial_and_conflicting_upload(self):
        with tempfile.TemporaryDirectory() as tmp:
            f = Path(tmp) / "one"
            f.write_text("test")
            checksum = "sha256:" + promotion["digest"](f)
            files = {"one": checksum, "two": checksum}
            asset = {
                "name": "one",
                "digest": "sha256:" + promotion["digest"](f),
                "state": "uploaded",
            }
            item = {
                "body": "- Fix project search.",
                "prerelease": False,
                "assets": [asset],
            }
            self.assertEqual(
                promotion["pending"](item, item["body"], files), {"two": checksum}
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
    def test_english_markdown_bullets(self):
        validate = runpy.run_path("scripts/pipeline/notes.py")["validate"]
        for n in [1, 3, 4, 7, 12]:
            text = "".join(f"- Fix issue #{i}.\n" for i in range(1, n + 1))
            self.assertEqual(validate(text), text)
        text = "- Show `/review` in **Settings → Commands**."
        self.assertEqual(validate(text), text + "\n")
        for bad in [
            "",
            "- ",
            "-   ",
            "- 123",
            "1. Fix a regression.",
            "## 1.0.0\n\n- Fix a regression.",
            "- Fix a regression.\nAnother item",
            "- Fix a regression.\n\n",
            "- 改进安装流程。",
            "- Fix 安装.",
            "- Fix a regression.\n- 修复问题。",
        ]:
            with self.subTest(text=bad), self.assertRaises(ValueError):
                validate(bad)

    def test_changelog_order_and_identity(self):
        render = runpy.run_path("scripts/pipeline/notes.py")["render"]
        entries = [
            ("v2.9.1.md", "- Add project search.\n"),
            ("v2.10.0.md", "- Fix project search.\n"),
            ("v2.9.11.md", "- Keep the search query.\n"),
        ]
        text = render("2.10.0", entries)
        self.assertTrue(text.startswith("# Changelog\n"))
        self.assertIn("[Semantic Versioning](https://semver.org/)", text)
        self.assertTrue(
            text.endswith(
                "## 2.10.0\n\n- Fix project search.\n\n"
                "## 2.9.11\n\n- Keep the search query.\n\n"
                "## 2.9.1\n\n- Add project search.\n"
            )
        )
        self.assertEqual(render("2.10.0", reversed(entries)), text)
        for invalid in ["v2.09.1.md", "v2.9.md", "release.md", "v2.9.1.md"]:
            with self.subTest(name=invalid), self.assertRaises(ValueError):
                render("2.10.0", [*entries, (invalid, "- Fix project search.")])
        for version in ["2.9.1", "3.0.0"]:
            with self.assertRaisesRegex(ValueError, "latest"):
                render(version, entries)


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

    def test_issue_guards_run_once_for_web_or_bff(self):
        for paths in (
            ["apps/web/src/main.tsx"],
            ["apps/bff/main.mts"],
            ["packages/protocol/src/issues.mts"],
        ):
            with self.subTest(paths=paths), patch("subprocess.run") as run:
                checks["run"](select(paths), Path.cwd())
                args = [arg for call in run.call_args_list for arg in call.args[0]]
                for name in ("issues", "issue-guard", "language-keys", "network"):
                    self.assertEqual(args.count(f"tests/{name}.mjs"), 1)

    def test_expansion(self):
        for name in ("package.json", "pnpm-lock.yaml", "unknown"):
            self.assertEqual(select([name]), checks["ALL"])
        self.assertIn("docker", select(["compose.release.yaml"]))
        self.assertIn("automation", select([".github/workflows/release.yml"]))


if __name__ == "__main__":
    unittest.main()
