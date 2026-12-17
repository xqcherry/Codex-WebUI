"""Per-user version switching. Only operate on verified installer-managed trees."""

import fcntl
import hashlib
import http.client
import json
import os
import re
import shutil
import socket
import struct
import subprocess
import sys
import tempfile
import time
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
HOME = Path.home()
DATA = Path(os.getenv("XDG_DATA_HOME") or HOME / ".local/share")
BASE = DATA / "codex-webui"
VERSIONS = BASE / "versions"
ENTRY = HOME / ".local/bin/codex-webui"
MENU = DATA / "applications/codex-webui.desktop"
UNIT = (
    Path(os.getenv("XDG_CONFIG_HOME") or HOME / ".config")
    / "systemd/user/codex-webui.service"
)
JOURNAL = BASE / "switch.json"
PREVIOUS = BASE / "previous"
CLI = "deploy/codex-webui"
REPO = "xqcherry/Codex-WebUI"


def require(ok, message):
    if not ok:
        raise ValueError(message)


def run(*args, **kw):
    return subprocess.run(args, check=True, timeout=kw.pop("timeout", 60), **kw)


def system(*args):
    return run(
        "systemctl", "--user", *args, UNIT.name, stdout=subprocess.PIPE, text=True
    ).stdout.strip()


def version(name):
    require(re.fullmatch(r"[0-9]+[.][0-9]+[.][0-9]+", name), "Invalid version")
    return tuple(map(int, name.split(".")))


def verify(root):
    version(root.name)
    require(
        root.parent == VERSIONS
        and not root.is_symlink()
        and root.stat().st_uid == os.getuid(),
        "Not a managed version",
    )
    require(
        (root / CLI).is_file()
        and (root / "deploy/maintenance.py").is_file()
        and json.loads((root / "package.json").read_text())["version"] == root.name,
        "Incompatible package",
    )
    manifest = root / "SHA256SUMS"
    run("sha256sum", "--strict", "--quiet", "-c", manifest, cwd=root)
    expected = {line[66:] for line in manifest.read_text().splitlines()}
    for p in root.rglob("*"):
        if p.is_symlink():
            require(root in p.resolve(strict=True).parents, "External link in package")
        elif not p.is_dir() and p != manifest:
            require("./" + str(p.relative_to(root)) in expected, f"Unmanaged file: {p}")


def fetch(url, dest=None):
    args = [
        "curl",
        "--proto",
        "=https",
        "--proto-redir",
        "=https",
        "-fsSL",
        "--max-time",
        "110",
        url,
    ]
    if dest:
        args += ["-o", dest]
    return run(*args, stdout=subprocess.PIPE, timeout=120).stdout


def download(tag):
    arch = {"x86_64": "x64", "aarch64": "arm64"}[os.uname().machine]
    name = f"codex-webui-{tag}-linux-{arch}"
    archive = name + ".tar.gz"
    target = VERSIONS / tag
    with tempfile.TemporaryDirectory(dir=VERSIONS) as directory:
        stage = Path(directory)
        url = f"https://github.com/{REPO}/releases/download/v{tag}/"
        fetch(url + archive, stage / archive)
        digest = run("sha256sum", archive, cwd=stage, stdout=subprocess.PIPE).stdout
        require(digest == fetch(url + archive + ".sha256"), "Release checksum mismatch")
        run(
            "tar",
            "--no-same-owner",
            "--no-same-permissions",
            "-xzf",
            archive,
            cwd=stage,
        )
        source = stage / name
        run("sha256sum", "--strict", "--quiet", "-c", "SHA256SUMS", cwd=source)
        if target.exists():
            require(
                (target / "SHA256SUMS").read_bytes()
                == (source / "SHA256SUMS").read_bytes(),
                "Existing version differs",
            )
        else:
            source.rename(target)
    return target


def atomic(path, text):
    if text is None:
        path.unlink(missing_ok=True)
        return
    with tempfile.TemporaryDirectory(dir=path.parent) as directory:
        tmp = Path(directory) / "new"
        if path == ENTRY:
            tmp.symlink_to(text)
        else:
            tmp.write_text(text)
        tmp.replace(path)


def probe(root, idle):
    home = os.path.realpath(os.getenv("CODEX_HOME") or HOME / ".codex")
    key = hashlib.sha256(os.fsencode(home)).hexdigest()[:20]
    directory = Path(f"/tmp/codex-webui-{os.getuid()}-{key}")
    if not root:
        if directory.exists():
            fd = os.open(directory, os.O_RDONLY | os.O_DIRECTORY | os.O_NOFOLLOW)
            try:
                fcntl.flock(fd, fcntl.LOCK_EX | fcntl.LOCK_NB)
            finally:
                os.close(fd)
        return
    pid = int(system("show", "-p", "MainPID", "--value"))
    with socket.socket(socket.AF_UNIX) as sock:
        sock.settimeout(2)
        sock.connect(str(directory / "control.status"))
        peer, uid, _ = struct.unpack(
            "3i", sock.getsockopt(socket.SOL_SOCKET, socket.SO_PEERCRED, 12)
        )
        require(
            uid == os.getuid()
            and peer == pid
            and Path(f"/proc/{pid}/cwd").resolve() == root,
            "Service identity mismatch",
        )
        state = sock.recv(8)
        require(
            state == b"idle" or (not idle and state == b"busy"),
            "Busy or unknown state; retry later",
        )


def start(root):
    system("start")
    # CLI schema probing and handshake may exceed 15 s on a cold ARM guest.
    deadline = time.monotonic() + 90
    while time.monotonic() < deadline:
        try:
            probe(root, False)
            conn = http.client.HTTPConnection(
                "127.0.0.1", int(os.getenv("PORT", "43101")), timeout=2
            )
            try:
                conn.request("GET", "/")
                if conn.getresponse().status == 200:
                    return
            finally:
                conn.close()
        except (OSError, ValueError, http.client.HTTPException):
            if system("show", "-p", "ActiveState", "--value") == "failed":
                break
        time.sleep(0.5)
    raise ValueError("New service failed health check")


def apply(record, target):
    old = VERSIONS / record["old"]
    for path, key in [(UNIT, "unit"), (MENU, "menu")]:
        if record[key]:
            atomic(
                path,
                record[key]
                .replace(str(old) + "/", str(target) + "/")
                .replace(f"WorkingDirectory={old}\n", f"WorkingDirectory={target}\n"),
            )
    atomic(ENTRY, target / CLI)
    if record["unit"]:
        run("systemctl", "--user", "daemon-reload")
    if record["running"]:
        start(target)


def recover(record):
    old = VERSIONS / record["old"]
    verify(old)
    if record["running"]:
        system("stop")
        # A broken candidate can exhaust StartLimitBurst for the same unit.
        # Clear its failure counter before starting the verified previous version.
        system("reset-failed")
    apply(record, old)
    atomic(PREVIOUS, record["previous"])
    JOURNAL.unlink()


def snapshot(state):
    require(state in ("absent", "inactive", "active"), "Unknown service state")
    record = {
        "old": ROOT.name,
        "running": state == "active",
        "unit": None,
        "menu": None,
        "previous": PREVIOUS.read_text() if PREVIOUS.exists() else None,
    }
    for path, marker, key in [
        (UNIT, "# Generated by codex-webui service.mjs", "unit"),
        (MENU, "# Generated by codex-webui desktop.py", "menu"),
    ]:
        if os.path.lexists(path):
            require(
                not path.is_symlink() and path.is_file(), f"Unexpected file: {path}"
            )
            text = path.read_text()
            require(
                text.startswith(marker + "\n")
                and (
                    f"WorkingDirectory={ROOT}\n" in text
                    if key == "unit"
                    else f"{ROOT}/deploy/desktop.py" in text
                ),
                f"Custom entry: {path}",
            )
            record[key] = text
    return record


def main(state, command, *args):
    os.umask(0o077)
    require(
        ROOT.parent == VERSIONS
        and VERSIONS.resolve() == VERSIONS
        and ENTRY.is_symlink()
        and ENTRY.readlink() == ROOT / CLI,
        "Not the active managed installation",
    )
    lock = os.open(VERSIONS, os.O_DIRECTORY)
    fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
    if JOURNAL.exists():
        require(command != "update" or not args, "Recovery required; run rollback")
        recover(json.loads(JOURNAL.read_text()))
        print("Restored interrupted switch; retry command")
        return
    verify(ROOT)
    if command == "update":
        latest = json.loads(
            fetch(f"https://api.github.com/repos/{REPO}/releases/latest")
        )["tag_name"]
        require(latest.startswith("v"), "Invalid release tag")
        tag = latest[1:]
        if version(tag) <= version(ROOT.name):
            print("Up to date:", ROOT.name)
            return
        print("Available:", tag)
        if args:
            return
        require(
            version(tag)[0] == version(ROOT.name)[0],
            "Major upgrade needs manual review",
        )
        target = download(tag)
    elif command == "rollback":
        require(PREVIOUS.is_file(), "No previous version")
        target = VERSIONS / PREVIOUS.read_text()
    else:
        require(command == "uninstall", "Unknown operation")
        target = None
    record = snapshot(state)
    if target:
        verify(target)
        require(
            version(target.name)[0] == version(ROOT.name)[0], "Incompatible version"
        )
    else:
        remove = [ROOT]
        if record["previous"]:
            old = VERSIONS / record["previous"]
            if old != ROOT and old.exists():
                verify(old)
                remove.append(old)
        for path in remove:
            data = Path(os.getenv("CODEX_HOME") or HOME / ".codex").resolve()
            require(
                path != data and path not in data.parents,
                "Data directory inside package",
            )
        print("Remove:", *remove, ENTRY, *[p for p in (UNIT, MENU) if p.exists()])
        if input("Type uninstall to confirm: ") != "uninstall":
            return
    probe(ROOT if record["running"] else None, True)
    if not target:
        if record["unit"]:
            run("node", ROOT / "deploy/service.mjs", "uninstall")
        if record["menu"]:
            MENU.unlink()
        ENTRY.unlink()
        PREVIOUS.unlink(missing_ok=True)
        for path in remove:
            shutil.rmtree(path)
        return
    atomic(JOURNAL, json.dumps(record))
    try:
        if record["running"]:
            system("stop")
        apply(record, target)
        atomic(PREVIOUS, ROOT.name)
        JOURNAL.unlink()
    except Exception:
        recover(record)
        raise
    print("Active version:", target.name)


if __name__ == "__main__":
    try:
        main(*sys.argv[1:])
    except (
        ValueError,
        OSError,
        KeyError,
        subprocess.SubprocessError,
        EOFError,
    ) as error:
        sys.exit(str(error))
