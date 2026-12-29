"""Exercise candidate sealing and interrupted promotion with no network or actual registry."""

import io
import json
import os
import sys
import tarfile
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

sys.path.insert(0, str(Path("scripts/pipeline").resolve()))
import bundle
import notes
import promote

import release


class Rehearsal(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.root = Path(tmp.name)
        self.addCleanup(os.chdir, Path.cwd())
        os.chdir(self.root)
        self.sha = "a" * 40
        self.tag = "v9.8.7"
        self.notes = "- Simplify installation.\n- Publish standalone images.\n"
        Path("package.json").write_text('{"version":"9.8.7"}')
        Path("compose.release.yaml").write_text("image: test:9.8.7")
        Path(".github/releases").mkdir(parents=True)
        Path(".github/releases/v9.8.6.md").write_text("- Add an installer.\n")
        Path(".github/releases/v9.8.7.md").write_text(self.notes)
        Path("CHANGELOG.md").write_text(notes.changelog())
        self.artifacts = self.root / "artifacts"
        for arch in bundle.NATIVE:
            dest = self.artifacts / ("native-" + arch)
            dest.mkdir(parents=True)
            name = "codex-webui-9.8.7-linux-" + arch
            archive = dest / (name + ".tar.gz")
            with tarfile.open(archive, "w:gz") as tar:
                body = f"Version: 9.8.7\nCommit: {self.sha}\n".encode()
                entry = tarfile.TarInfo(name + "/BUILD.txt")
                entry.size = len(body)
                tar.addfile(entry, io.BytesIO(body))
            (dest / (archive.name + ".sha256")).write_text(
                bundle.digest(archive) + "  " + archive.name + "\n"
            )
            (dest / "install-codex-webui.sh").write_text("installer")
        report = {
            "ready": True,
            "target": self.sha,
            "candidate": {"version": "9.8.7", "commit": self.sha},
            "gates": {"shortRun": True, "revision": True, "loadIdentity": True},
        }
        (self.artifacts / "native-x64/gate.json").write_text(json.dumps(report))
        for arch in bundle.IMAGES:
            dest = self.artifacts / ("image-" + arch)
            dest.mkdir()
            (dest / "image.tar.gz").write_text(arch)
            (dest / "id.txt").write_text(
                "sha256:" + bundle.digest(dest / "image.tar.gz")
            )
        self.data = bundle.manifest(self.artifacts, self.sha, "123")

    def test_annotated_tag_reads_only_its_committed_notes(self):
        env = {k: v for k, v in os.environ.items() if not k.startswith("GIT_")}
        env.update(
            HOME=str(self.root), GIT_CONFIG_NOSYSTEM="1", GIT_CONFIG_GLOBAL=os.devnull
        )
        with patch.dict(os.environ, env, clear=True):
            git = release.git
            git("init", "-q")
            git("config", "user.name", "Release test")
            git("config", "user.email", "release@example.invalid")
            git("add", "CHANGELOG.md", ".github/releases")
            git("commit", "-qm", "Prepare test notes")
            sha = git("rev-parse", "HEAD")
            Path(".github/releases/v9.8.7.md").write_text("- Edit the local copy.\n")
            release.ensure_tag(sha, self.tag)
            release.ensure_tag(sha, self.tag)
            self.assertEqual(git("cat-file", "-t", self.tag), "tag")
            self.assertEqual(git("rev-parse", self.tag + "^{}"), sha)
            self.assertEqual(
                git("for-each-ref", "--format=%(contents)", "refs/tags/" + self.tag),
                self.notes.strip(),
            )
            Path(".github/releases/v9.8.8.md").write_text("- 更新安装流程。\n")
            git("add", ".github/releases")
            git("commit", "-qm", "Invalid notes")
            with self.assertRaisesRegex(ValueError, "English"):
                release.ensure_tag(git("rev-parse", "HEAD"), "v9.8.8")
            self.assertFalse(git("tag", "-l", "v9.8.8"))

    def test_seal_covers_the_entire_changelog(self):
        log = Path("CHANGELOG.md")
        self.assertEqual(self.data["sha256"]["CHANGELOG.md"], bundle.digest(log))
        Path(".github/releases/v9.8.6.md").write_text("- Add a Linux installer.\n")
        with self.assertRaisesRegex(ValueError, "CHANGELOG.md"):
            bundle.manifest(self.artifacts, self.sha, "123")
        log.write_text(notes.changelog())
        self.assertNotEqual(self.data, bundle.manifest(self.artifacts, self.sha, "123"))

    def test_seal_and_mutations(self):
        self.assertEqual(len(promote.assets(self.artifacts, "9.8.7")), 6)
        self.assertEqual(self.data, bundle.manifest(self.artifacts, self.sha, "123"))
        self.assertNotEqual(self.data, bundle.manifest(self.artifacts, self.sha, "124"))
        (self.artifacts / "image-amd64/image.tar.gz").write_text("changed")
        self.assertNotEqual(self.data, bundle.manifest(self.artifacts, self.sha, "123"))
        with self.assertRaises(ValueError):
            bundle.manifest(self.artifacts, "b" * 40, "123")
        (self.artifacts / "native-arm64/install-codex-webui.sh").write_text("other")
        with self.assertRaisesRegex(ValueError, "installer mismatch"):
            bundle.manifest(self.artifacts, self.sha, "123")

    def test_delayed_release_lifecycle(self):
        files = promote.assets(self.artifacts, "9.8.7")
        uploads = [
            {
                "name": name,
                "state": "uploaded",
                "digest": "sha256:" + bundle.digest(path),
            }
            for name, path in files.items()
        ]
        draft = {
            "id": 42,
            "tag_name": self.tag,
            "draft": True,
            "prerelease": False,
            "body": self.notes,
            "assets": [],
        }
        ready = dict(draft, assets=uploads)
        public = dict(ready, draft=False)
        partial = dict(draft, assets=uploads[:-1])
        busy = dict(draft, assets=[dict(uploads[0], state="starter")])
        for misses in (0, 1, 3):
            reads = (
                [partial, busy, ready, ready, None, public]
                if misses
                else [ready, public]
            )
            with (
                self.subTest(misses=misses),
                patch.object(
                    promote,
                    "release",
                    side_effect=[None] * (1 + misses) + [draft, public],
                ),
                patch.object(
                    promote, "read_release", side_effect=reads + [public]
                ) as query,
                patch.object(promote.subprocess, "run") as write,
                patch.object(promote.time, "sleep") as sleep,
            ):
                promote.publish_release(self.tag, self.notes, files)
                promote.publish_release(self.tag, self.notes, files)
                commands = [c.args[0] for c in write.call_args_list]
                self.assertEqual(len(commands), 8)
                self.assertIn("--verify-tag", commands[0])
                self.assertEqual({c[-1] for c in commands[1:-1]}, set(files.values()))
                self.assertIn("PATCH", commands[-1])
                self.assertTrue(
                    all(c.args[0] == "releases/42" for c in query.call_args_list)
                )
                delays = [*promote.BACKOFF[:misses], 1, 2, 1, 2] if misses else []
                self.assertEqual([c.args[0] for c in sleep.call_args_list], delays)

        with (
            patch.object(
                promote, "read_release", side_effect=[None, partial, public]
            ) as query,
            patch.object(promote.time, "sleep"),
        ):
            self.assertEqual(release.public_release(self.tag, self.notes), public)
            self.assertTrue(
                all(
                    c.args[0] == "releases/tags/" + self.tag
                    for c in query.call_args_list
                )
            )

    def test_draft_timeout_and_notes_conflict(self):
        files = promote.assets(self.artifacts, "9.8.7")
        with (
            patch.object(promote, "release", return_value=None) as lookup,
            patch.object(promote.subprocess, "run") as write,
            patch.object(promote.time, "sleep") as sleep,
            self.assertRaisesRegex(
                TimeoutError, "draft timed out: 7 attempts, waited 61s.*resume v9.8.7"
            ),
        ):
            promote.publish_release(self.tag, self.notes, files)
        self.assertEqual(lookup.call_count, 8)
        write.assert_called_once()
        self.assertEqual(
            [c.args[0] for c in sleep.call_args_list], [1, 2, 4, 8, 16, 30]
        )

        conflict = {
            "id": 42,
            "tag_name": self.tag,
            "draft": True,
            "prerelease": False,
            "body": "wrong",
        }
        with (
            patch.object(promote, "release", return_value=conflict),
            patch.object(promote.subprocess, "run") as write,
            self.assertRaisesRegex(ValueError, "notes"),
        ):
            promote.publish_release(self.tag, self.notes, files)
        write.assert_not_called()

    def test_partial_draft_then_replay(self):
        state = {}
        files = promote.assets(self.artifacts, "9.8.7")

        interrupted = False

        def gh(cmd, check, capture_output):
            nonlocal interrupted
            if cmd[2] == "create":
                body = Path(cmd[cmd.index("--notes-file") + 1]).read_text()
                self.assertEqual(body, self.notes)
                state.update(
                    id=42,
                    tag_name=self.tag,
                    draft=True,
                    prerelease=False,
                    body=body,
                    assets=[],
                )
            elif "POST" in cmd:
                self.assertIn("/releases/42/assets?", cmd[2])
                if len(state["assets"]) == 2 and not interrupted:
                    interrupted = True
                    raise ConnectionError("interrupted before upload")
                path = cmd[-1]
                state["assets"].append(
                    {
                        "name": cmd[2].split("name=")[1],
                        "digest": "sha256:" + bundle.digest(path),
                        "state": "uploaded",
                    }
                )
                if len(state["assets"]) == 1:
                    raise ConnectionError("interrupted after server accepted upload")
            elif "PATCH" in cmd:
                self.assertEqual(len(state["assets"]), 6)
                state["draft"] = False
            else:
                self.fail(cmd)

        with (
            patch.object(promote, "release", lambda tag, deadline: state or None),
            patch.object(promote, "read_release", lambda path, deadline: state),
            patch.object(promote.subprocess, "run", gh),
            patch.object(promote.time, "sleep"),
        ):
            with self.assertRaisesRegex(TimeoutError, "upload not visible"):
                promote.publish_release(self.tag, self.notes, files)
            self.assertTrue(state["draft"])
            promote.publish_release(self.tag, self.notes, files)
            promote.publish_release(self.tag, self.notes, files)
            self.assertFalse(state["draft"])
            self.assertEqual(len(state["assets"]), 6)

    def test_registry_recovery(self):
        prefix = "ghcr.io/fixture/project"
        tag = prefix + ":9.8.7"
        images = {tag + "-amd64": {"config": {"digest": self.data["images"]["amd64"]}}}
        calls = []

        def docker(cmd, check):
            self.assertEqual(cmd[0], "docker")
            calls.append(cmd[1])
            if cmd[1] == "push":
                self.assertEqual(cmd[2], tag + "-arm64")
                images[cmd[2]] = {"config": {"digest": self.data["images"]["arm64"]}}
            elif cmd[1] == "buildx":
                images[tag] = {"manifests": []}
                for arch in bundle.IMAGES:
                    images[tag]["manifests"].append(
                        {
                            "platform": {"architecture": arch, "os": "linux"},
                            "digest": arch,
                        }
                    )
                    images[prefix + "@" + arch] = images[tag + "-" + arch]

        with (
            patch.dict(os.environ, GITHUB_REPOSITORY="fixture/project"),
            patch.object(promote, "registry", images.get),
            patch.object(promote.subprocess, "run", docker),
        ):
            promote.publish_images(self.artifacts, self.data)
            promote.publish_images(self.artifacts, self.data)
            self.assertEqual(calls, ["load", "tag", "push", "buildx"])
            images[tag + "-amd64"]["config"]["digest"] = "changed"
            with self.assertRaisesRegex(ValueError, "image conflict"):
                promote.publish_images(self.artifacts, self.data)


if __name__ == "__main__":
    unittest.main()
