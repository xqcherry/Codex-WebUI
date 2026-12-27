"""Offline checks for the project's published guides. Run from the repo root."""

import argparse
import json
import os
import re
import subprocess
import sys
from collections import Counter
from functools import lru_cache
from pathlib import Path
from urllib.parse import unquote, urlsplit

sys.path.insert(0, str(Path(__file__).resolve().parents[4] / "scripts/pipeline"))
from notes import render

GUIDES = ["overview", "features", "commands", "architecture", "installation", "docker"]
README = ("README.md", "README.zh-CN.md")
START = "deploy/START.md"


class Source:
    def __init__(self, staged):
        self.index = None
        if staged:
            names = subprocess.check_output(["git", "ls-files", "-z"], text=True)
            self.index = set(names.split("\0"))

    def exists(self, path):
        if self.index is not None:
            return path in self.index
        return Path(path).is_file() and Path(path).resolve().is_relative_to(Path.cwd())

    def read(self, path):
        if self.index is not None:
            return subprocess.check_output(["git", "show", ":" + path], text=True)
        return Path(path).read_text(encoding="utf-8")


def anchors(markdown):
    used = set()
    for heading in re.findall(r"^#{1,6} +(.+)$", markdown, re.MULTILINE):
        base = re.sub(r"[^\w -]", "", heading.strip().lower()).replace(" ", "-")
        slug = base
        i = 0
        while slug in used:
            i += 1
            slug = f"{base}-{i}"
        used.add(slug)
    return used


def examples(text):
    for block in re.findall(
        r"^```(?:sh|bash)\n(.*?)^```", text, re.MULTILINE | re.DOTALL
    ):
        for line in block.splitlines():
            code = re.split(r"(?:^|\s+)#", line)[0].strip()
            if code:
                yield code


def check(source, package=None):
    errors = []
    read = lru_cache(None)(source.read)

    def expect(ok, path, reason):
        if not ok:
            errors.append(f"{path}: {reason}")

    def field(path, pattern):
        match = re.search(pattern, read(path), re.MULTILINE)
        if not match:
            raise ValueError(f"{path}: cannot identify {pattern}")
        return match[1]

    paths = check_links(source, read, expect, package)
    if not paths:
        return errors
    notes = (
        source.index
        if source.index is not None
        else map(str, Path(".github/releases").glob("*.md"))
    )
    entries = (
        (Path(name).name, read(name))
        for name in notes
        if re.fullmatch(r"\.github/releases/[^/]+\.md", name)
    )
    expect(
        read("CHANGELOG.md")
        == render(json.loads(read("package.json"))["version"], entries),
        "CHANGELOG.md",
        "out of sync with release notes; run python3 scripts/pipeline/notes.py --write",
    )
    check_commands(read, field, expect)
    check_deployment(paths, read, field, expect)
    return errors


def check_links(source, read, expect, package):
    files = (
        source.index
        if source.index is not None
        else map(str, Path("docs").glob("*.md"))
    )
    guides = set(GUIDES)
    for name in files:
        if re.fullmatch(r"docs/[^/]+\.md", name):
            guides.add(Path(name).stem.removesuffix(".en"))
    pairs = [README] + [(f"docs/{g}.en.md", f"docs/{g}.md") for g in sorted(guides)]
    paths = [p for pair in pairs for p in pair] + [START, "CHANGELOG.md"]
    for path in paths:
        expect(source.exists(path), path, "missing published document")
    if not all(source.exists(path) for path in paths):
        return []

    links = {}
    for path in paths:
        if package:
            dest = package / ("START.md" if path == START else path)
            expect(
                dest.is_file()
                and not dest.is_symlink()
                and dest.read_text(encoding="utf-8") == read(path),
                path,
                "missing or stale in package",
            )
        links[path] = set()
        prose = re.sub(r"^```.*?^```", "", read(path), flags=re.DOTALL | re.MULTILINE)
        for href in re.findall(r"\]\(([^)\s]+)\)", prose):
            url = urlsplit(href)
            if url.scheme or url.netloc:
                continue
            target = (
                os.path.normpath(Path(path).parent / unquote(url.path))
                if url.path
                else path
            )
            links[path].add(target)
            if not source.exists(target):
                expect(False, path, f"broken link {href}")
            elif url.fragment and target.endswith(".md"):
                expect(
                    unquote(url.fragment) in anchors(read(target)),
                    path,
                    f"broken anchor {href}",
                )

    for path in README:
        expect("CHANGELOG.md" in links[path], path, "missing link to CHANGELOG.md")
    english = {en for en, _ in pairs}
    chinese = {zh for _, zh in pairs}
    for en, zh in pairs:
        for path, other, foreign in ((en, zh, chinese), (zh, en, english)):
            for target in sorted((links[path] & foreign) - {other}):
                expect(False, path, f"wrong language for guide link {target}")
            expect(other in links[path], path, f"missing language switch to {other}")
        if list(examples(read(en))) != list(examples(read(zh))):
            print(f"Review: {en} / {zh}: shell examples differ", file=sys.stderr)

    return paths


def check_commands(read, field, expect):
    scope = "apps/web/src/release-scope.ts"
    core = field(scope, r"const core\s*=\s*new Set\(\[([\s\S]*?)\]\)")
    commands = re.findall(r'"([a-z0-9_-]+)"', re.sub(r"//.*", "", core))
    expect(bool(commands), scope, "empty release command set")
    for path in ("docs/commands.md", "docs/commands.en.md"):
        rows = re.findall(r"^\|\s*`/([^`]+)`\s*\|", read(path), re.MULTILINE)
        want, got = Counter(commands), Counter(rows)
        expect(
            want == got, path, f"missing {list(want - got)}, extra {list(got - want)}"
        )
    for path in README:
        for count in re.findall(r"(\d+)\s*(?:slash commands|项斜杠命令)", read(path)):
            expect(
                int(count) == len(commands),
                path,
                f"expected {len(commands)} slash commands",
            )


def check_deployment(paths, read, field, expect):
    pkg = json.loads(read("package.json"))
    port = field("apps/bff/main.mts", r"process\.env\.PORT\s*\|\|\s*(\d+)")
    for path in ("compose.yaml", "compose.release.yaml"):
        defaults = re.findall(r"CODEX_WEBUI_PORT:-(\d+)", read(path))
        expect(set(defaults) == {port}, path, f"expected default port {port}")
    image = field("compose.release.yaml", r"^\s*image:.*codex-webui:([^}\s]+)")
    expect(
        image == pkg["version"], "compose.release.yaml", f"expected {pkg['version']}"
    )
    badge = field("docs/release.svg", r">v([^<]+)</text>")
    expect(badge == pkg["version"], "docs/release.svg", "release badge version mismatch")
    checks = read("deploy/checks.sh")
    expect(
        "PORT:-" + port + "}" in checks,
        "deploy/checks.sh",
        f"default port should be {port}",
    )
    native = dict(re.findall(r'"Linux (\w+)"\)\s*echo (\w+)', checks))
    expect(
        native == {"x86_64": "x64", "aarch64": "arm64"},
        "deploy/checks.sh",
        "Linux architecture mapping",
    )
    for path, var in (
        ("deploy/install.sh", "version"),
        ("deploy/release.sh", "ui_version"),
    ):
        expect(
            "arch=$(linux_arch)" in read(path)
            and f"codex-webui-${var}-linux-$arch" in read(path),
            path,
            "expected architecture-specific package",
        )
    flags = set(
        re.findall(
            r"--[\w-]+", field("deploy/install.sh", r"case \$1 in([\s\S]*?)esac")
        )
    )
    for workflow, expected in (
        ("candidate", set(native.values())),
        ("container", {"amd64", "arm64"}),
    ):
        path = f".github/workflows/{workflow}.yml"
        matrix = re.findall(
            r"^\s*-\s*\{arch:\s*(\w+),\s*runner:\s*([\w.-]+)", read(path), re.MULTILINE
        )
        expect(
            {a for a, _ in matrix} == expected,
            path,
            f"build matrix needs {sorted(expected)}",
        )
        for arch, runner in matrix:
            expect(
                (arch == "arm64") == runner.endswith("-arm"),
                path,
                f"{arch} runner {runner}",
            )
        constants = "scripts/pipeline/bundle.py"
        name = "NATIVE" if workflow == "candidate" else "IMAGES"
        publish = field(constants, rf"^{name} = (.+)$")
        expect(
            set(re.findall(r'"(\w+)"', publish)) == expected,
            constants,
            f"publish needs {sorted(expected)}",
        )

    for path in paths:
        text = read(path)
        if path in README or path.startswith(
            ("docs/installation", "docs/docker", "docs/architecture")
        ):
            default = field(path, r"`(?:127\.0\.0\.1:)?(\d{4,5})`")
            expect(default == port, path, f"default port should be {port}")
            for local in re.findall(r"127\.0\.0\.1:(\d+)", text):
                if local != port:
                    print(
                        f"Review: {path}: custom port {local}, default {port}",
                        file=sys.stderr,
                    )
        if (
            path in README
            or path == START
            or path.startswith(("docs/installation", "docs/docker"))
        ):
            platforms = [
                line
                for line in text.splitlines()
                if "Linux " in line and ("Node.js" in line or "Platform:" in line)
            ]
            expect(
                platforms
                and all("x64" in line and "ARM64" in line for line in platforms),
                path,
                "expected Linux x64 and ARM64",
            )
            for version in re.findall(r"\bpnpm (\d+\.\d+\.\d+)", text):
                expect(
                    "pnpm@" + version == pkg["packageManager"].split("+")[0],
                    path,
                    "pnpm version differs",
                )
            for minimum in re.findall(r"Node\.js ([\d.]+)\+", text):
                expect(
                    ">=" + minimum == pkg["engines"]["node"],
                    path,
                    "Node.js requirement differs",
                )
            for option in re.findall(r"bash install-codex-webui\.sh (--[\w-]+)", text):
                expect(option in flags, path, f"unknown installer option {option}")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    mode = parser.add_mutually_exclusive_group()
    mode.add_argument(
        "--staged", action="store_true", help="read Git index instead of working tree"
    )
    mode.add_argument(
        "--package", type=Path, help="compare extracted release with sources"
    )
    args = parser.parse_args()
    try:
        failures = check(Source(args.staged), args.package)
    except (OSError, ValueError, KeyError, subprocess.CalledProcessError) as exc:
        sys.exit(f"Docs check failed: {exc}")
    if failures:
        sys.exit("\n".join(failures))
    print(
        "Docs OK: bilingual guides, English changelog, links, commands and deployment contracts"
    )
