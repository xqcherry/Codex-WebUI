"""Exercise the real Linux menu, GTK and HTTP handler on a private bus/display."""

import errno
import json
import os
import runpy
import shutil
import socket
import subprocess as sp
import sys
import tempfile
import time
from pathlib import Path
from hashlib import sha256


ARCH = {"x86_64": "x64", "aarch64": "arm64"}[os.uname().machine]


def run():
    with tempfile.TemporaryDirectory() as temp, socket.socket() as port:
        # Keep the accessibility tree scoped to this test, never the login session.
        (Path(temp) / "private-desktop").touch()
        port.bind(("127.0.0.1", 0))
        env = {
            "HOME": temp,
            "XDG_RUNTIME_DIR": temp,
            "GDK_BACKEND": "broadway",
            "BROADWAY_DISPLAY": ":87",
            "GSETTINGS_BACKEND": "memory",
            "GIO_USE_VFS": "local",
            "GTK_A11Y": "always",
            "LANG": "C.UTF-8",
            "PATH": os.environ["PATH"],
            "CODEX_BIN": shutil.which("codex"),
            "CHROMIUM": os.environ["CHROMIUM"],
            "PORT": str(port.getsockname()[1]),
            "TEST_APP_ROOT": str(Path(os.environ.get("TEST_APP_ROOT", ".")).resolve()),
        }
        if assets := os.environ.get("TEST_INSTALL_ASSETS"):
            env["TEST_INSTALL_ASSETS"] = str(Path(assets).resolve())
        port.close()
        sp.run(
            ["dbus-run-session", "--", sys.executable, "-I", __file__, temp],
            env=env,
            check=True,
        )


def wait_for(fn, description):
    deadline = time.monotonic() + 35
    while time.monotonic() < deadline:
        if result := fn():
            return result
        time.sleep(0.1)
    raise TimeoutError(description)


def exercise(home):
    import gi

    gi.require_version("Atspi", "2.0")
    from gi.repository import Atspi

    root = Path(os.environ["TEST_APP_ROOT"])
    from_installer = "TEST_INSTALL_ASSETS" in os.environ
    if from_installer:
        version = json.loads((root / "package.json").read_text())["version"]
        filename = f"codex-webui-{version}-linux-{ARCH}.tar.gz"
        assets = Path(os.environ["TEST_INSTALL_ASSETS"])
        installer = assets / filename.replace(".tar.gz", "-install-codex-webui.sh")
        used = home / ".local/share"
        root = used / "codex-webui/versions" / version
        menu = used / "applications/codex-webui.desktop"
        bad = home / "bad-assets"
        bad.mkdir()
        (bad / filename).symlink_to(assets / filename)
        (bad / (filename + ".sha256")).write_text("0" * 64 + "  " + filename + "\n")
        invalid = sp.run(["bash", installer, "--from-dir", bad], capture_output=True)
        assert invalid.returncode == 1 and b"SHA-256 mismatch" in invalid.stderr
        assert not root.exists() and not menu.exists()
        print("installer rejects bad checksum without installing", flush=True)

        menu.parent.mkdir(parents=True)
        menu.write_text("custom entry\n")
        command = ["bash", installer, "--from-dir", assets]
        assert sp.run(command, capture_output=True).returncode == 1
        assert menu.read_text() == "custom entry\n" and root.is_dir()
        menu.unlink()
        sp.run(command, check=True)
        expected = menu.read_bytes()
        before = menu.stat().st_ino
        sp.run(command, check=True)
        assert menu.stat().st_ino == before and menu.read_bytes() == expected
        assert not (home / ".codex").exists()
        assert not (home / ".config/systemd").exists()
        assert sha256((root / "package.json").read_bytes()).hexdigest() in (root / "SHA256SUMS").read_text()
        print("installer preserves custom menu, is repeatable, and does not touch Codex or systemd", flush=True)
    local = runpy.run_path(str(root / "deploy/desktop.py"))["Local"]()
    app = root / "Codex Web UI"
    if not app.exists() and root == Path(__file__).resolve().parents[1]:
        app = root / "deploy/desktop.py"
    # Only this test profile has the handler. Use a disposable local link.
    apps = home / ".local/share/applications"
    apps.mkdir(parents=True, exist_ok=True)
    (home / ".config").mkdir()
    (home / ".config/mimeapps.list").write_text(
        "[Default Applications]\nx-scheme-handler/http=browser.desktop\n"
    )
    os.mkfifo(home / "input", 0o600)
    handler = home / "browser"
    handler.write_text("""#!/bin/bash
set -euo pipefail
test "$#" = 1
[[ "$1" == "http://127.0.0.1:$PORT/?token="* ]]
cd "$SUITE"
# Chromium needs no desktop services. Avoid starting a document portal mount.
export DBUS_SESSION_BUS_ADDRESS="unix:path=$HOME/no-browser-bus"
timeout 30 cat "$HOME/input" | node tests/desktop-pair.mjs
touch "$HOME/paired"
""")
    handler.chmod(0o700)
    (apps / "browser.desktop").write_text(f"""[Desktop Entry]
Type=Application
Name=Test Chromium
Exec="{handler}" %u
MimeType=x-scheme-handler/http;
""")
    os.environ["SUITE"] = str(Path(__file__).resolve().parents[1])
    desktop = Atspi.get_desktop(0)

    def lookup(node, name):
        if node.get_name() == name:
            return node
        for n in range(node.get_child_count()):
            if found := lookup(node.get_child_at_index(n), name):
                return found
        return None

    def widget(name):
        return wait_for(lambda: lookup(desktop, name), name)

    def click(name):
        if not widget(name).do_action(0):
            raise RuntimeError(name)

    display = sp.Popen(["broadwayd", "-u", home / "display", ":87"], stdout=sp.DEVNULL)
    try:
        wait_for((home / "display").exists, "display")
        if not from_installer:
            with sp.Popen([app], cwd=home) as first:
                try:
                    click("安装与服务管理")
                    click("安装菜单入口")
                    wait_for(local.desktop.exists, "menu")
                    click("Close")
                    first.wait(timeout=6)
                finally:
                    if first.poll() is None:
                        first.terminate()
        sp.run(["desktop-file-validate", local.desktop], check=True)
        sp.run(["gtk-launch", "codex-webui"], check=True, timeout=8)
        field = widget("访问密钥")

        def ticket():
            if field.get_character_count() == 43:
                return Atspi.Text.get_text(field, 0, 43)

        code = wait_for(ticket, "automatic pairing")

        def send():
            try:
                fd = os.open(home / "input", os.O_WRONLY | os.O_NONBLOCK)
            except OSError as e:
                if e.errno == errno.ENXIO:
                    return False
                raise
            with os.fdopen(fd, "w") as pipe:
                json.dump(
                    {"origin": "http://127.0.0.1:" + local.port, "code": code}, pipe
                )
            return True

        wait_for(send, "HTTP handler")
        wait_for((home / "paired").exists, "Chromium")
        click("安装与服务管理")
        click("移除菜单入口")
        wait_for(lambda: not local.desktop.exists(), "remove")
        click("Close")
        wait_for(lambda: desktop.get_child_count() == 0, "launcher closed")
        print(
            "desktop icon -> install -> gtk-launch -> HTTP handler -> Chromium -> remove OK"
        )
    finally:
        try:
            if local.standalone():
                local.standalone(stop=True)
        finally:
            display.terminate()
            display.wait(timeout=4)


if __name__ == "__main__":
    if len(sys.argv) == 1:
        run()
    else:
        home = Path(sys.argv[1])
        if (
            home != Path.home()
            or not (home / "private-desktop").is_file()
            or (home / ".config").exists()
        ):
            raise RuntimeError("expected dedicated test profile")
        exercise(home)
