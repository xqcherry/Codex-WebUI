"""Seal or verify only the files consumed by the tag workflow."""

import hashlib
import json
import re
import sys
import tarfile
from pathlib import Path

from notes import changelog

NATIVE = ("x64", "arm64")
IMAGES = ("amd64", "arm64")


def require(condition, reason):
    if not condition:
        raise ValueError(reason)


def digest(path):
    result = hashlib.sha256()
    with path.open("rb") as stream:
        for block in iter(lambda: stream.read(1024 * 1024), b""):
            result.update(block)
    return result.hexdigest()


def version():
    value = json.loads(Path("package.json").read_text())["version"]
    require(re.fullmatch(r"\d+\.\d+\.\d+", value), "invalid version")
    return value


def manifest(root, sha, run):
    v = version()
    require(re.fullmatch("[a-f0-9]{40}", sha) and run.isdigit(), "invalid identity")
    notes = Path(f".github/releases/v{v}.md")
    log = Path("CHANGELOG.md")
    require(log.read_text(encoding="utf-8") == changelog(), "stale CHANGELOG.md")
    files = [notes, log, Path("compose.release.yaml")]
    gate = root / "native-x64/gate.json"
    report = json.loads(gate.read_text())
    require(
        report["ready"] is True
        and report["target"] == sha
        and report["candidate"]["version"] == v
        and report["candidate"]["commit"] == sha
        and all(
            report["gates"].get(k) is True
            for k in ("revision", "loadIdentity", "shortRun")
        ),
        "failed candidate gate",
    )
    files.append(gate)
    for arch in NATIVE:
        folder = root / f"native-{arch}"
        base = f"codex-webui-{v}-linux-{arch}"
        archive = folder / (base + ".tar.gz")
        checksum = folder / (archive.name + ".sha256")
        require(
            checksum.read_text() == f"{digest(archive)}  {archive.name}\n",
            "checksum mismatch",
        )
        with tarfile.open(archive) as tar:
            build = tar.extractfile(base + "/BUILD.txt").read().decode().splitlines()
            require(
                build[:2] == [f"Version: {v}", f"Commit: {sha}"],
                "archive identity mismatch",
            )
        installer = folder / "install-codex-webui.sh"
        require(
            installer.read_bytes()
            == (root / "native-x64" / installer.name).read_bytes(),
            "installer mismatch",
        )
        files.extend([archive, checksum, installer])
    ids = {}
    for arch in IMAGES:
        folder = root / f"image-{arch}"
        identity = folder / "id.txt"
        ids[arch] = identity.read_text().strip()
        require(re.fullmatch("sha256:[0-9a-f]{64}", ids[arch]), "invalid image ID")
        files.extend([identity, folder / "image.tar.gz"])
    return {
        "version": v,
        "commit": sha,
        "run": run,
        "images": ids,
        "checks": {
            "native": list(NATIVE),
            "compose": list(IMAGES),
            "short": report["gates"],
        },
        "sha256": {
            str(p.relative_to(root) if p.is_relative_to(root) else p): digest(p)
            for p in files
        },
    }


if __name__ == "__main__":
    mode, folder, sha, run = sys.argv[1:]
    root = Path(folder)
    data = manifest(root, sha, run)
    if mode == "seal":
        Path("manifest.json").write_text(
            json.dumps(data, sort_keys=True, indent=2) + "\n"
        )
    else:
        require(
            mode == "verify"
            and data == json.loads((root / "seal/manifest.json").read_text()),
            "bundle mismatch",
        )
