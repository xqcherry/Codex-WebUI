"""Isolated Linux launcher integration, real CLI without model calls."""

import http.client
import json
import os
import runpy
import shutil
import socket
import subprocess
import tempfile
import unittest
from pathlib import Path

ROOT = Path(os.environ.get("TEST_APP_ROOT", Path(__file__).resolve().parents[1]))
CHROMIUM = os.environ.get("CHROMIUM")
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

    def test_window(self):
        import time

        display = self.root / "runtime"
        display.mkdir(mode=0o700)
        os.environ.update(
            XDG_RUNTIME_DIR=str(display), GDK_BACKEND="broadway", BROADWAY_DISPLAY=":77"
        )
        server = subprocess.Popen(
            ["broadwayd", "-u", str(display / "gui"), ":77"], stdout=subprocess.DEVNULL
        )

        def shutdown():
            server.terminate()
            server.wait(timeout=4)

        self.addCleanup(shutdown)
        for _ in range(100):
            if (display / "gui").exists():
                break
            time.sleep(0.02)
        import gi

        gi.require_version("Gtk", "3.0")
        from gi.repository import GLib, Gtk

        opened = []
        window = runpy.run_path(str(ROOT / "deploy/desktop.py"))["window"](
            self.local, opened.append
        )
        self.addCleanup(window.destroy)

        def walk(widget):
            yield widget
            if isinstance(widget, Gtk.Container):
                for child in widget.get_children():
                    yield from walk(child)

        widgets = list(walk(window))
        controls = {b.get_label(): b for b in widgets if isinstance(b, Gtk.Button)}
        field = next(e for e in widgets if isinstance(e, Gtk.Entry))

        def click(name):
            controls[name].clicked()
            deadline = time.monotonic() + 35
            while not controls["打开工作区"].is_sensitive():
                self.assertLess(time.monotonic(), deadline)
                GLib.MainContext.default().iteration(False)
                time.sleep(0.01)

        click("安装菜单入口")
        self.assertTrue(self.local.desktop.exists())
        click("本机诊断")
        self.assertTrue(
            any(
                isinstance(x, Gtk.Label) and "Codex CLI " in x.get_text()
                for x in widgets
            )
        )
        click("打开工作区")
        self.assertEqual(opened, ["http://127.0.0.1:" + os.environ["PORT"]])
        first = field.get_text()
        self.assertEqual(len(first), 43)
        if CHROMIUM:
            subprocess.run(
                ["node", Path(__file__).with_name("desktop-pair.mjs")],
                check=True,
                timeout=25,
                env=dict(os.environ, CHROMIUM=CHROMIUM),
                input=json.dumps({"origin": opened[0], "code": first}),
                text=True,
            )
        click("重新获取配对码")
        self.assertTrue(len(field.get_text()) == 43 and first != field.get_text())
        self.assertEqual(len(opened), 1)
        click("移除菜单入口")
        self.assertFalse(self.local.desktop.exists())
        self.assertFalse(field.get_text())

    def test_reopen_and_stop(self):
        local = self.local
        self.assertFalse(local.standalone())
        local.pair()
        second = Local()
        self.assertTrue(second.standalone())
        self.assertTrue(second.standalone(stop=True))
        self.assertEqual(local.child.wait(timeout=3), 0)
        self.assertFalse(second.standalone())
        local.pair()
        self.assertTrue(local.standalone(stop=True))
        self.assertIsNone(local.child)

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
        for key, value in (
            ("PORT", os.environ["PORT"]),
            ("CODEX_HOME", local.home),
            ("CODEX_BIN", local.cli),
        ):
            self.assertIn(f'"{key}={value}"', local.desktop.read_text())
        contents = local.desktop.read_text()
        local.desktop.write_text(contents.replace(str(ROOT), "/alternate"))
        previous = local.desktop.read_bytes()
        for remove in (False, True):
            with self.assertRaisesRegex(RuntimeError, "另一程序目录"):
                local.shortcut(remove)
            self.assertEqual(local.desktop.read_bytes(), previous)
        local.desktop.write_text(contents)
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

    def test_autostart_files(self):
        # Use the real systemctl offline unit-file implementation. No connection
        # to the host's user bus and no real login or session change.
        runtime = self.root / "runtime"
        runtime.mkdir(mode=0o700)
        local = self.local
        local.env.update(
            SYSTEMD_OFFLINE="1",
            XDG_RUNTIME_DIR=str(runtime),
            XDG_CONFIG_HOME=str(local.config),
        )
        self.assertTrue(local.config.is_relative_to(self.root))
        link = local.unit.parent / "default.target.wants" / local.unit.name
        self.assertEqual(local.autostart(), "absent")
        local.manage("enable")
        self.assertEqual(local.autostart(), "enabled")
        self.assertEqual(link.resolve(strict=True), local.unit)
        self.assertEqual(
            local.command(
                "/usr/bin/systemctl", "--user", "is-enabled", local.unit.name
            ).stdout,
            b"enabled\n",
        )
        local.manage("disable")
        self.assertEqual(local.autostart(), "disabled")
        self.assertFalse(link.is_symlink())
        self.assertTrue(local.unit.exists())
        local.manage("enable")
        self.assertTrue(link.is_symlink())
        # With no session bus, a failed stop must preserve the target link.
        del local.env["SYSTEMD_OFFLINE"]
        with self.assertRaises(RuntimeError):
            local.manage("uninstall")
        self.assertTrue(link.is_symlink())
        self.assertTrue(local.unit.is_file())
        local.env["SYSTEMD_OFFLINE"] = "1"
        local.manage("uninstall")
        self.assertFalse(link.is_symlink())
        self.assertFalse(local.unit.exists())
        self.assertTrue(local.home.is_dir())

    def test_failed_reload(self):
        local = self.local
        local.prepare()
        tools = self.root / "tools"
        tools.mkdir()
        (tools / "systemctl").symlink_to("/usr/bin/false")
        local.env["PATH"] = str(tools)

        def install():
            self.assertNotEqual(
                local.command(local.node, "deploy/service.mjs", "install").returncode, 0
            )

        install()
        self.assertFalse(local.unit.exists())
        old = "# Generated by codex-webui service.mjs\n[Unit]\nDescription=old\n"
        local.unit.write_text(old)
        install()
        self.assertEqual(local.unit.read_text(), old)

    def test_missing_cli(self):
        self.local.cli = self.root / "missing"
        with self.assertRaisesRegex(RuntimeError, "CLI"):
            self.local.pair()
        self.assertIsNone(self.local.child)


if __name__ == "__main__":
    unittest.main()
