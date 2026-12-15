"""Isolated Linux launcher integration, real CLI without model calls."""

import http.client
import json
import os
from pathlib import Path
import runpy
import shutil
import socket
import subprocess
import tempfile
import unittest

ROOT = Path(__file__).resolve().parents[1]
Local = runpy.run_path(str(ROOT / "deploy/desktop.py"))["Local"]


class Desktop(unittest.TestCase):
    def setUp(self):
        original = os.environ.copy()
        self.addCleanup(os.environ.update, original)
        self.addCleanup(os.environ.clear)
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.root = Path(temp.name)
        cli = shutil.which("codex")
        with socket.socket() as s:
            s.bind(("127.0.0.1", 0))
            port = s.getsockname()[1]
        os.environ.clear()
        os.environ.update(
            HOME=temp.name,
            CODEX_BIN=cli,
            PATH=original["PATH"],
            PORT=str(port),
            LANG="C.UTF-8",
            DBUS_SESSION_BUS_ADDRESS="unix:path=" + temp.name + "/missing",
        )
        self.local = Local()
        self.addCleanup(self.cleanup_child)

    def cleanup_child(self):
        if self.local.child and self.local.child.poll() is None:
            self.local.child.terminate()
            self.assertEqual(self.local.child.wait(timeout=40), 0)

    def test_service(self):
        local = self.local
        url, code = local.pair()
        self.assertEqual(url, "http://127.0.0.1:" + os.environ["PORT"])
        client = http.client.HTTPConnection(
            "127.0.0.1", int(os.environ["PORT"]), timeout=8
        )
        self.addCleanup(client.close)
        headers = {
            "Origin": url,
            "Sec-Fetch-Site": "same-origin",
            "X-Webui": "1",
            "Content-Type": "application/json",
        }

        def post(name, body, status):
            client.request("POST", "/api/v1/" + name, json.dumps(body), headers)
            r = client.getresponse()
            self.assertEqual(r.status, status)
            if r.getheader("set-cookie"):
                headers["Cookie"] = r.getheader("set-cookie").split(";")[0]
            return json.loads(r.read())

        headers["X-Page"] = post("session", {"code": code}, 200)["page"]
        post("session", {"code": code}, 401)
        self.assertFalse(post("status", {}, 200).get("startupFault"))
        second = Local()
        other, fresh = second.pair()
        self.assertIsNone(second.child)
        self.assertEqual(other, url)
        self.assertTrue(fresh != code)
        post("session", {"code": fresh}, 200)
        self.assertNotIn(code, Path(f"/proc/{local.child.pid}/cmdline").read_text())

    def test_shortcut(self):
        local = self.local
        local.shortcut()
        subprocess.run(["desktop-file-validate", local.desktop], check=True)
        local.shortcut(remove=True)
        self.assertFalse(local.desktop.exists())
        local.desktop.write_text("user")
        for remove in (False, True):
            with self.assertRaises(RuntimeError):
                local.shortcut(remove)
        self.assertEqual(local.desktop.read_text(), "user")

    def test_reject_foreign_service(self):
        local = self.local
        local.prepare()
        local.unit.parent.mkdir(parents=True)
        local.unit.write_text("user")
        for action in ("stop", "restart", "uninstall", "enable"):
            with self.assertRaisesRegex(RuntimeError, "其他版本"):
                local.manage(action)
        self.assertEqual(local.unit.read_text(), "user")

    def test_missing_cli(self):
        self.local.cli = self.root / "missing"
        with self.assertRaisesRegex(RuntimeError, "CLI"):
            self.local.pair()
        self.assertIsNone(self.local.child)


if __name__ == "__main__":
    unittest.main()
