"""Build CHANGELOG.md from the English notes used for each tag and Release."""

import argparse
import json
import re
import sys
from pathlib import Path

INTRO = """# Changelog

All notable changes to this project are documented here.
This project follows [Semantic Versioning](https://semver.org/).
"""


def validate(text):
    lines = text.splitlines()
    if not lines:
        raise ValueError("Provide at least one English release note")
    for n, line in enumerate(lines, 1):
        if not re.fullmatch(r"- \S.*", line) or line != line.rstrip():
            raise ValueError(
                f"Line {n}: expected a single Markdown bullet starting with '- '"
            )
        # Catch missing prose and mixed scripts. Allow typographic punctuation
        # such as arrows and curly quotes; editors still review the wording.
        if not re.search(r"[A-Za-z]{2,}", line) or any(
            c.isalpha() and not c.isascii() for c in line
        ):
            raise ValueError(f"Line {n}: write release notes in English")
    return "\n".join(lines) + "\n"


def render(current, entries):
    """Order stable versions numerically, including in a shallow CI checkout."""
    releases = {}
    for name, text in entries:
        match = re.fullmatch(r"v([0-9]+\.[0-9]+\.[0-9]+)\.md", name)
        if not match:
            raise ValueError(f"Invalid release note filename: {name}")
        version = tuple(map(int, match[1].split(".")))
        if ".".join(map(str, version)) != match[1] or version in releases:
            raise ValueError(f"Invalid or duplicate version: {name}")
        try:
            body = validate(text)
        except ValueError as exc:
            raise ValueError(f"{name}: {exc}") from exc
        releases[version] = f"## {match[1]}\n\n{body}"
    versions = sorted(releases, reverse=True)
    if not versions or ".".join(map(str, versions[0])) != current:
        raise ValueError(f"Expected v{current}.md as the latest release note")
    return "\n".join([INTRO, *(releases[v] for v in versions)])


def changelog(root=Path(".")):
    version = json.loads((root / "package.json").read_text())["version"]
    files = (root / ".github/releases").glob("*.md")
    return render(version, ((p.name, p.read_text(encoding="utf-8")) for p in files))


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    mode = parser.add_mutually_exclusive_group()
    mode.add_argument("file", nargs="?", type=Path, help="Check a single notes file")
    mode.add_argument("--write", action="store_true", help="Regenerate CHANGELOG.md")
    args = parser.parse_args()
    try:
        if args.file:
            validate(args.file.read_text(encoding="utf-8"))
        elif args.write:
            Path("CHANGELOG.md").write_text(changelog(), encoding="utf-8")
        elif Path("CHANGELOG.md").read_text(encoding="utf-8") != changelog():
            raise ValueError(
                "Stale CHANGELOG.md: run python3 scripts/pipeline/notes.py --write"
            )
    except (ValueError, OSError) as exc:
        sys.exit(str(exc))
