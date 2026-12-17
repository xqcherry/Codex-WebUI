"""Run with python3 tests/deployment.py; never address the real user bus."""

import hashlib
import os
import runpy
import shutil
import socket
import subprocess
import tarfile
import tempfile
import unittest
from pathlib import Path
from unittest.mock import MagicMock, call, patch

ARCH = {"x86_64": "x64", "aarch64": "arm64"}[os.uname().machine]


ROOT = Path(__file__).resolve().parents[1]
CLI = ROOT / "deploy/codex-webui"


class Deployment(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory(prefix="web ui ")
        self.addCleanup(tmp.cleanup)
        self.home = Path(tmp.name)
        binary = self.home / "codex"
        binary.write_text(
            '#!/bin/sh\ncase "$1" in\n--version) echo codex-cli 0.178.0;;\nlogin) echo secret; exit "${LOGIN:-0}";;\nesac\n'
        )
        binary.chmod(0o700)
        with socket.socket() as sock:
            sock.bind(("127.0.0.1", 0))
            port = sock.getsockname()[1]
        self.env = {
            "HOME": tmp.name,
            "PATH": os.environ["PATH"],
            "CODEX_HOME": tmp.name,
            "CODEX_BIN": str(binary),
            "PORT": str(port),
            "XDG_RUNTIME_DIR": tmp.name,
            "DBUS_SESSION_BUS_ADDRESS": "unix:path=/nonexistent/webui-test-bus",
        }

    def invoke(self, *args, code=0, exe=CLI):
        result = subprocess.run(
            [exe, *args],
            env=self.env,
            check=False,
            text=True,
            stdout=subprocess.PIPE,
            stderr=subprocess.STDOUT,
            timeout=20,
        )
        self.assertEqual(result.returncode, code, result.stdout)
        self.assertNotIn("secret", result.stdout)
        return result.stdout

    def installer(self):
        path = self.home / "install"
        script = (ROOT / "deploy/install.sh").read_text()
        path.write_text(
            script.replace("@VERSION@", "1.0.0").replace(
                "# EMBED_CHECKS", (ROOT / "deploy/checks.sh").read_text()
            )
        )
        path.chmod(0o700)
        return path

    def archive(self):
        name = f"codex-webui-1.0.0-linux-{ARCH}"
        src = self.home / name
        src.mkdir()
        (src / "deploy").mkdir()
        (src / "deploy/codex-webui").write_text("#!/bin/sh")
        (src / "deploy/codex-webui").chmod(0o700)
        (src / "SHA256SUMS").write_text(
            subprocess.check_output(
                ["sha256sum", "deploy/codex-webui"], cwd=src, text=True
            )
        )
        archive = self.home / (name + ".tar.gz")
        with tarfile.open(archive, "w:gz") as tar:
            tar.add(src, arcname=name)
        digest = hashlib.sha256(archive.read_bytes()).hexdigest()
        Path(str(archive) + ".sha256").write_text(f"{digest}  {archive.name}\n")
        return archive

    def test_install(self):
        installer = self.installer()
        before = list(self.home.iterdir())
        self.invoke("--check", exe=installer)
        self.assertEqual(before, list(self.home.iterdir()))
        self.invoke("--desktop", "--server", exe=installer, code=1)
        archive = self.archive()
        args = ["--from-dir", self.home]
        self.invoke(*args, "--desktop", exe=installer, code=1)
        entry = self.home / ".local/bin/codex-webui"
        self.assertFalse(entry.is_symlink())
        for _ in range(2):
            self.assertIn("--foreground", self.invoke(*args, exe=installer))
        self.assertTrue(entry.is_symlink())
        entry.unlink()
        entry.write_text("mine")
        self.invoke(*args, exe=installer, code=1)
        self.assertEqual(entry.read_text(), "mine")
        archive.write_text("bad")
        self.assertIn("mismatch", self.invoke(*args, exe=installer, code=1))

    def test_display_detection(self):
        for display in ("DISPLAY", "WAYLAND_DISPLAY", "BROADWAY_DISPLAY"):
            for ssh, mode in [("", "desktop"), ("remote", "server")]:
                result = subprocess.check_output(
                    ["bash", "-c", "source deploy/checks.sh; detect_mode"],
                    cwd=ROOT,
                    env={**self.env, display: ":87", "SSH_CONNECTION": ssh},
                    text=True,
                )
                self.assertEqual(result.strip(), mode)

    def test_architecture(self):
        for machine, expected in [
            ("aarch64", "arm64"),
            ("x86_64", "x64"),
            ("other", ""),
        ]:
            result = subprocess.run(
                [
                    "bash",
                    "-c",
                    'source deploy/checks.sh; uname() { echo "Linux $machine"; }; linux_arch',
                ],
                cwd=ROOT,
                env={**self.env, "machine": machine},
                check=False,
                text=True,
                capture_output=True,
            )
            self.assertEqual(result.stdout.strip(), expected)
            self.assertEqual(result.returncode, 0 if expected else 1)

    def test_doctor(self):
        self.assertIn("SKIP GTK", self.invoke("doctor"))
        self.env["LOGIN"] = "1"
        self.assertIn("ERROR authentication", self.invoke("doctor", code=1))
        with socket.socket() as listener:
            listener.bind(("127.0.0.1", int(self.env["PORT"])))
            self.assertIn("ERROR port", self.invoke("doctor", code=1))
        self.env["CODEX_HOME"] = "/"
        self.assertIn("ERROR CODEX_HOME", self.invoke("doctor", code=1))

    def test_systemd_switch(self):
        api = runpy.run_path(str(ROOT / "deploy/maintenance.py"))
        apply = api["apply"]
        a = api["VERSIONS"] / "1.0.0"
        b = api["VERSIONS"] / "1.1.0"
        record = {
            "old": a.name,
            "unit": f"WorkingDirectory={a}\n",
            "menu": None,
            "running": True,
        }
        run = MagicMock()
        atomic = MagicMock()
        start = MagicMock()
        with patch.dict(apply.__globals__, run=run, atomic=atomic, start=start):
            apply(record, b)
            run.assert_called_once_with("systemctl", "--user", "daemon-reload")
            atomic.assert_any_call(api["UNIT"], f"WorkingDirectory={b}\n")
            start.assert_called_once_with(b)

    def test_failed_unit_recovery(self):
        recover = runpy.run_path(str(ROOT / "deploy/maintenance.py"))["recover"]
        events = MagicMock()
        record = {"old": "1.0.0", "running": True, "previous": None}
        with patch.dict(
            recover.__globals__,
            system=events.system,
            apply=events.apply,
            verify=MagicMock(),
            atomic=MagicMock(),
            JOURNAL=MagicMock(),
        ):
            recover(record)
        self.assertEqual(
            events.mock_calls,
            [
                call.system("stop"),
                call.system("reset-failed"),
                call.apply(record, recover.__globals__["VERSIONS"] / "1.0.0"),
            ],
        )

    def test_slow_start(self):
        start = runpy.run_path(str(ROOT / "deploy/maintenance.py"))["start"]
        clock = MagicMock()
        clock.monotonic.side_effect = [0, 1, 21]
        probe = MagicMock(side_effect=[ConnectionRefusedError(), None])
        with (
            patch.dict(start.__globals__, system=MagicMock(), time=clock, probe=probe),
            patch("http.client.HTTPConnection") as connection,
        ):
            connection.return_value.getresponse.return_value.status = 200
            start(ROOT)
            self.assertEqual(probe.call_count, 2)
            clock.monotonic.side_effect = [0, 1, 91]
            probe.side_effect = ValueError("fault")
            with self.assertRaisesRegex(ValueError, "health check"):
                start(ROOT)

    def test_version_switch(self):
        base = self.home / ".local/share/codex-webui"
        entry = self.home / ".local/bin/codex-webui"
        entry.parent.mkdir(parents=True)
        for tag in ["1.0.0", "1.1.0"]:
            root = base / "versions" / tag
            (root / "deploy").mkdir(parents=True)
            for name in ("checks.sh", "codex-webui", "maintenance.py"):
                shutil.copy(ROOT / "deploy" / name, root / "deploy")
            (root / "package.json").write_text('{"version":"' + tag + '"}')
            files = [
                "./" + str(p.relative_to(root)) for p in root.rglob("*") if p.is_file()
            ]
            (root / "SHA256SUMS").write_bytes(
                subprocess.check_output(["sha256sum", *files], cwd=root)
            )
        entry.symlink_to(root / "deploy/codex-webui")
        (base / "previous").write_text("1.0.0")
        self.assertIn("1.0.0", self.invoke("rollback", exe=entry))
        curl = self.home / "curl"
        curl.write_text("""#!/bin/sh
case "$8" in
  */latest) echo '{"tag_name":"v1.1.0"}';;
  *.sha256) cat "$HOME/digest";;
  *.tar.gz) cp "$HOME/archive" "${10}";;
  *) exit 2;;
esac
""")
        curl.chmod(0o700)
        self.env["PATH"] = str(self.home) + ":" + self.env["PATH"]
        self.assertIn("Available", self.invoke("update", "--check", exe=entry))
        name = f"codex-webui-1.1.0-linux-{ARCH}"
        archive = self.home / "archive"
        with tarfile.open(archive, "w:gz") as tar:
            tar.add(root, arcname=name)
        checksum = self.home / "digest"
        checksum.write_text("wrong")
        self.assertIn("checksum mismatch", self.invoke("update", exe=entry, code=1))
        checksum.write_text(
            hashlib.sha256(archive.read_bytes()).hexdigest() + "  " + name + ".tar.gz\n"
        )
        self.assertIn("1.1.0", self.invoke("update", exe=entry))
        extra = root / "mine"
        extra.write_text("preserve")
        self.assertIn("Unmanaged", self.invoke("rollback", exe=entry, code=1))
        extra.unlink()
        result = subprocess.run(
            [entry, "uninstall"],
            env=self.env,
            check=False,
            text=True,
            capture_output=True,
            input="uninstall\n",
        )
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertFalse(entry.is_symlink())
        self.assertTrue((self.home / "codex").exists())

    def test_management(self):
        self.invoke("stop", "--foreground", code=2)
        self.assertIn("absent", self.invoke("status"))
        self.assertIn("--foreground", self.invoke("start", code=1))
        path = self.home / ".config/systemd/user/codex-webui.service"
        path.parent.mkdir(parents=True)
        path.write_text("custom")
        self.assertIn("Custom", self.invoke("stop", code=1))
        self.assertEqual(path.read_text(), "custom")


if __name__ == "__main__":
    unittest.main()
