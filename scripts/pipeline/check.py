"""Select checks from Git paths; CI and local commands use the same groups."""

import argparse
import os
import shutil
import subprocess
import tempfile
import uuid
from pathlib import Path

DOCS = ".agents/skills/codex-webui-docs/scripts/check.py"
ALL = {"build", "core", "browser", "deploy", "automation", "docker"}


CORE_TESTS = (
    "core", "cli-capabilities", "project", "access", "chat", "events", "terminal",
    "delivery/release-gate.test",
)
CORE_PATHS = {f"tests/{name}.mjs" for name in CORE_TESTS} | {"tests/production-pty.mjs"}
BROWSER_PATHS = {
    f"tests/{name}.mjs" for name in (
        "appearance", "browser", "chinese-ui", "continuity", "isolated",
        "linked-delivery", "mobile", "modes", "native-recovery", "orca",
        "pairing-resilience", "panels", "password-manager", "reading",
        "readme-screenshots", "sidebar-recovery", "standalone", "startup",
        "workspace", "workspace-fixture",
    )
}


def select(paths):
    groups = set()
    for p in paths:
        if p.startswith(("docs/", ".github/releases/")) or p.endswith(".md"):
            continue
        if p.startswith("packages/protocol/"):
            groups.update(("build", "core", "browser"))
        elif p.startswith("apps/web/") or p in BROWSER_PATHS or (
            p.startswith("tests/") and p.endswith("-browser.mjs")
        ):
            groups.update(("build", "browser"))
        elif p.startswith("apps/bff/") or p in CORE_PATHS:
            groups.update(("build", "core"))
        elif p.startswith(
            (
                "Dockerfile",
                "compose.",
                ".dockerignore",
                ".env.example",
                "deploy/docker",
                "tests/container-",
            )
        ):
            groups.update(("deploy", "docker"))
        elif p.startswith(("deploy/", "tests/deployment", "tests/desktop")):
            groups.add("deploy")
            if p == "deploy/release.sh":
                groups.add("automation")
        elif p.startswith(
            (
                ".github/",
                ".agents/",
                "scripts/pipeline/",
                "tests/docs-guard",
                "tests/pipeline",
            )
        ):
            groups.add("automation")
        else:
            return ALL.copy()
    return groups


def changed(args):
    def names(*cmd):
        return subprocess.check_output(["git", *cmd, "-z"]).decode().split("\0")[:-1]

    diff = ["diff", "--no-renames", "--name-only"]
    if args.staged:
        return names(*diff, "--cached")
    if args.base:
        return names(*diff, args.base, "HEAD")
    return names(*diff, "HEAD") + names("ls-files", "--others", "--exclude-standard")


def run(groups, root, install=False):
    def call(*args, **kwargs):
        subprocess.run(args, cwd=root, check=True, **kwargs)

    call("python3", DOCS)
    for note in sorted((root / ".github/releases").glob("v*.md")):
        call("python3", "scripts/pipeline/notes.py", str(note))
    if "automation" in groups:
        lint = (
            ["actionlint"]
            if shutil.which("actionlint")
            else ["go", "run", "github.com/rhysd/actionlint/cmd/actionlint@v1.7.9"]
        )
        call(
            *lint,
            *sorted(
                str(p.relative_to(root))
                for p in (root / ".github/workflows").glob("*.yml")
            ),
        )
        call("python3", "tests/docs-guard.py")
        call("python3", "tests/pipeline.py")
        call("python3", "tests/pipeline-rehearsal.py")
        for p in sorted((root / "scripts/pipeline").glob("*.sh")):
            call("bash", "-n", str(p))
    if install and groups & {"build", "core", "browser"}:
        call("pnpm", "install", "--frozen-lockfile")
    if "build" in groups:
        call("pnpm", "build")
    if "core" in groups:
        with tempfile.TemporaryDirectory(prefix="webui-core-") as home:
            call(
                "node",
                "--test",
                *(f"tests/{name}.mjs" for name in CORE_TESTS),
                env={**os.environ, "CODEX_HOME": home},
            )
        call("node", "tests/production-pty.mjs")
    if "browser" in groups:
        call("pnpm", "test:continuity")
    if "deploy" in groups:
        call("bash", "-n", "deploy/release.sh")
        call("python3", "-B", "tests/deployment.py")
    if "docker" in groups:
        image = "codex-webui:check-" + uuid.uuid4().hex
        call("docker", "build", "-t", image, ".")
        try:
            call(
                "bash",
                "tests/container-release.sh",
                env={**os.environ, "CODEX_WEBUI_IMAGE": image},
            )
        finally:
            call("docker", "image", "rm", image)


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    mode = parser.add_mutually_exclusive_group()
    mode.add_argument("--staged", action="store_true")
    mode.add_argument("--base")
    mode.add_argument("--full", action="store_true")
    mode.add_argument("--groups", nargs="+", choices=sorted(ALL))
    parser.add_argument("--plan", action="store_true")
    args = parser.parse_args()
    groups = (
        ALL if args.full else set(args.groups) if args.groups else select(changed(args))
    )
    print("docs", *sorted(groups), flush=True)
    if args.plan:
        raise SystemExit()
    if args.staged:
        with tempfile.TemporaryDirectory() as directory:
            subprocess.run(
                ["git", "checkout-index", "--all", f"--prefix={directory}/"], check=True
            )
            run(groups, Path(directory), True)
    else:
        run(groups, Path.cwd())
