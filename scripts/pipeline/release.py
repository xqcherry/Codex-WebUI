"""Local release coordinator. Only --publish allows remote writes."""

import argparse
import json
import re
import subprocess
import tempfile
import time
from contextlib import contextmanager
from pathlib import Path

from bundle import require
from notes import changelog, validate
from promote import api, candidate, check_recovery_tree, output

REPO = "xqcherry/Codex-WebUI"
DOCS = ".agents/skills/codex-webui-docs/scripts/check.py"


def git(*args):
    return output("git", *args)


def call(*args, cwd=None):
    subprocess.run(args, cwd=cwd, check=True)


def remote():
    rows = git("ls-remote", "origin", "refs/heads/*", "refs/tags/v*")
    return {name: sha for sha, name in (r.split() for r in rows.splitlines())}


def bump(old, level):
    numbers = list(map(int, old.split(".")))
    i = ["major", "minor", "patch"].index(level)
    return ".".join(map(str, [*numbers[:i], numbers[i] + 1, *([0] * (2 - i))]))


@contextmanager
def worktree(commit):
    with tempfile.TemporaryDirectory() as tmp:
        root = Path(tmp) / "checkout"
        call("git", "worktree", "add", "--detach", root, commit)
        try:
            yield root
        finally:
            # This worktree is disposable, never a user's checkout.
            call("git", "worktree", "remove", "--force", root)


def clean():
    require(
        git("branch", "--show-current") == "dev" and not git("status", "--porcelain"),
        "start on a clean dev",
    )
    require(
        "branch refs/heads/main" not in git("worktree", "list", "--porcelain"),
        "main is checked out elsewhere",
    )


def prepare(args):
    clean()
    notes = validate(args.notes.read_text(encoding="utf-8"))
    main, dev = git("rev-parse", "main"), git("rev-parse", "dev")
    old = json.loads(git("show", "main:package.json"))["version"]
    v = bump(old, args.bump)
    branch = "release/" + v
    refs = remote()
    require(refs["refs/heads/main"] == main, "fetch and reconcile main first")
    upstream = refs["refs/heads/dev"]
    call("git", "merge-base", "--is-ancestor", upstream, dev)
    call("git", "merge-base", "--is-ancestor", main, dev)
    require(
        not git("branch", "--list", branch)
        and not git("tag", "-l", "v" + v)
        and "refs/heads/" + branch not in refs
        and "refs/tags/v" + v not in refs,
        "version already exists; use resume",
    )
    with worktree(main) as root:
        for pick in args.pick:
            require(re.fullmatch("[a-f0-9]{7,40}", pick), "use commit IDs")
            sha = git("rev-parse", "--verify", pick + "^{commit}")
            call("git", "merge-base", "--is-ancestor", sha, dev)
            call("git", "cherry-pick", "-x", sha, cwd=root)
        require(git("-C", root, "diff", "--name-only", main, "HEAD"), "empty release")
        pkg = root / "package.json"
        compose = root / "compose.release.yaml"
        for path, prefix in [
            (pkg, '"version": "'),
            (compose, "codex-webui:"),
            (root / "docs/release.svg", ">v"),
        ]:
            text = path.read_text()
            require(text.count(prefix + old) == 1, "unexpected starting version")
            path.write_text(text.replace(prefix + old, prefix + v))
        note = root / f".github/releases/v{v}.md"
        require(
            not note.exists() or note.read_text(encoding="utf-8") == notes,
            "conflicting notes",
        )
        note.write_text(notes, encoding="utf-8")
        (root / "CHANGELOG.md").write_text(changelog(root), encoding="utf-8")
        call(
            "git",
            "add",
            "package.json",
            "compose.release.yaml",
            "docs/release.svg",
            "CHANGELOG.md",
            str(note.relative_to(root)),
            cwd=root,
        )
        call("python3", DOCS, "--staged", cwd=root)
        call("git", "diff", "--cached", "--check", main, cwd=root)
        require(
            "export const showDeferred = false;"
            in (root / "apps/web/src/release-scope.ts").read_text(),
            "dev scope",
        )
        call(
            "git",
            "commit",
            "-m",
            f"chore(release): {v}",
            "-m",
            f"Release-Main: {main}\nRelease-Dev: {dev}\nRemote-Dev: {upstream}",
            cwd=root,
        )
        call("git", "branch", branch, git("-C", root, "rev-parse", "HEAD"))
    print("Prepared", branch, git("rev-parse", branch), flush=True)
    return v


def published_run(tag, sha):
    rows = api(f"actions/workflows/release.yml/runs?head_sha={sha}")["workflow_runs"]
    return next(
        (
            r
            for r in rows
            if r["head_branch"] == tag
            and r["head_sha"] == sha
            and r["event"] in ("push", "workflow_dispatch")
            and r["head_repository"]["full_name"] == REPO
        ),
        None,
    )


def wait_run(find, retry):
    for _ in range(24):
        run = find()
        if run:
            break
        time.sleep(5)
    require(run, "workflow did not start; inspect Actions")
    rid = str(run["id"])
    print(run["html_url"], flush=True)
    if run["conclusion"] and run["conclusion"] != "success":
        require(
            retry, "failed workflow: resolve cause, then resume with --retry-failed"
        )
        call("gh", "run", "rerun", rid, "--failed")
    if run["conclusion"] != "success":
        call("gh", "run", "watch", rid, "--exit-status", "--interval", "15")
    result = api("actions/runs/" + rid)
    require(
        result["conclusion"] == "success" and result["head_sha"] == run["head_sha"],
        "run changed",
    )
    return rid


def seal(rid, sha, v):
    artifacts = api(f"actions/runs/{rid}/artifacts")["artifacts"]
    names = {x["name"] for x in artifacts if not x["expired"]}
    require(
        names == {"native-arm64", "native-x64", "image-amd64", "image-arm64", "seal"},
        "candidate incomplete or expired; rebuild",
    )
    with tempfile.TemporaryDirectory() as tmp:
        call("gh", "run", "download", rid, "-n", "seal", "-D", tmp)
        data = json.loads((Path(tmp) / "manifest.json").read_text())
    require(
        (data["run"], data["commit"], data["version"]) == (rid, sha, v)
        and data["checks"]["short"].get("shortRun") is True,
        "invalid seal",
    )
    return data


def ensure_tag(sha, tag):
    # Read the sealed commit, not the local dev checkout or the full changelog.
    notes = validate(git("show", f"{sha}:.github/releases/{tag}.md")).rstrip("\n")
    if not git("tag", "-l", tag):
        call("git", "tag", "-a", tag, sha, "-m", notes)
    require(
        git("cat-file", "-t", "refs/tags/" + tag) == "tag"
        and git("rev-parse", tag + "^{commit}") == sha
        and git("for-each-ref", "--format=%(contents)", "refs/tags/" + tag) == notes,
        "local tag mismatch",
    )


def integrate(sha, tag, branch, base, dev, upstream, rid, approved):
    with worktree(dev) as root:
        call("git", "merge", "--no-edit", sha, cwd=root)
        merged = git("-C", root, "rev-parse", "HEAD")
        call("git", "merge-base", "--is-ancestor", sha, merged)
        require(
            "export const showDeferred = true;"
            in (root / "apps/web/src/release-scope.ts").read_text(),
            "lost dev scope",
        )
        require(
            json.loads((root / "package.json").read_text())["version"] == tag[1:],
            "dev version mismatch",
        )
        call("git", "diff", "--check", sha, merged)
        require(
            json.loads((root / "package.json").read_text())["scripts"]["dev:instance"]
            == json.loads(git("show", dev + ":package.json"))["scripts"][
                "dev:instance"
            ],
            "lost dev instance",
        )
        call("pnpm", "install", "--frozen-lockfile", cwd=root)
        call(
            "python3",
            "scripts/pipeline/check.py",
            "--groups",
            "build",
            "core",
            "browser",
            "deploy",
            "automation",
            cwd=root,
        )
        require(not git("-C", root, "status", "--porcelain"), "dirty verified dev")
        clean()
        refs = remote()
        require(
            refs["refs/heads/main"] == git("rev-parse", "main") == base
            and refs["refs/heads/dev"] == upstream
            and git("rev-parse", "dev") == dev
            and refs["refs/heads/" + branch] == sha
            and "refs/tags/" + tag not in refs,
            "release inputs changed",
        )
        require(str(candidate(REPO, sha, tag[1:])["id"]) == rid, "candidate superseded")
        require(
            seal(rid, sha, tag[1:]) == approved, "candidate changed after verification"
        )
        ensure_tag(sha, tag)
        call(
            "git",
            "push",
            "--atomic",
            "--no-follow-tags",
            "origin",
            f"{sha}:refs/heads/main",
            f"{merged}:refs/heads/dev",
            f"refs/tags/{tag}:refs/tags/{tag}",
        )
        after = remote()
        require(
            after["refs/heads/main"] == after["refs/tags/" + tag + "^{}"] == sha
            and after["refs/heads/dev"] == merged,
            "verify remote refs",
        )
        call("git", "update-ref", "refs/heads/main", sha, base)
    call("git", "merge", "--ff-only", merged)


def resume(v, args):
    clean()
    require(
        output(
            "gh", "repo", "view", "--json", "nameWithOwner", "--jq", ".nameWithOwner"
        )
        == REPO,
        "unexpected repository",
    )
    require(
        git("remote", "get-url", "--push", "origin")
        in (
            f"git@github.com:{REPO}.git",
            f"https://github.com/{REPO}.git",
            f"https://github.com/{REPO}",
        ),
        "unexpected push remote",
    )
    branch, tag = "release/" + v, "v" + v
    ref = "refs/heads/" + branch
    refs = remote()
    tagged = refs.get("refs/tags/" + tag + "^{}")
    require(tagged or "refs/tags/" + tag not in refs, "unexpected lightweight tag")
    recovery = None
    if tagged:
        require(not args.rebuild, "published tags cannot be rebuilt in place")
        sha = tagged
        require(refs.get(ref, sha) == sha, "tag conflict")
        if refs["refs/heads/main"] != sha:
            recovery = refs["refs/heads/main"]
            require(git("rev-parse", "main") == recovery, "fetch main and verify")
            check_recovery_tree(sha, recovery)
            if not published_run("main", recovery):
                require(
                    args.retry_failed
                    and refs.get(ref) == sha
                    and published_run(tag, sha)["conclusion"] == "failure",
                    "manual recovery requires a failed tagged run and its candidate",
                )
                call("gh", "workflow", "run", "release.yml", "--ref", "main")
    else:
        if ref in refs and not git("branch", "--list", branch):
            call("git", "fetch", "origin", ref + ":" + ref)
        sha = git("rev-parse", branch)

        def trailer(name):
            return git("log", "-1", f"--format=%(trailers:key={name},valueonly)", sha)

        base, dev, upstream = map(
            trailer, ("Release-Main", "Release-Dev", "Remote-Dev")
        )
        require(
            refs["refs/heads/main"] == git("rev-parse", "main") == base
            and git("rev-parse", "dev") == dev
            and refs["refs/heads/dev"] == upstream,
            "branch changed; re-evaluate",
        )
        if ref in refs and refs[ref] != sha:
            previous = refs[ref]
            require(
                not args.rebuild and git("rev-parse", sha + "^") == previous,
                "candidate branch conflict",
            )
            failed = candidate(REPO, previous, v)
            require(
                failed and failed["conclusion"] == "failure",
                "only advance a failed candidate",
            )
            require(
                git(
                    "log",
                    "-1",
                    "--format=%(trailers:key=Release-Main,valueonly)",
                    previous,
                )
                == base,
                "different release lineage",
            )
        call("git", "merge-base", "--is-ancestor", base, sha)
        require(
            json.loads(git("show", sha + ":package.json"))["version"] == v,
            "wrong candidate version",
        )
        if args.rebuild:
            current = candidate(REPO, sha, v)
            require(
                ref in refs and current and current["status"] == "completed",
                "no completed candidate to rebuild",
            )
            rid = str(current["id"])
            call("gh", "run", "rerun", rid)
            for _ in range(24):
                if api("actions/runs/" + rid)["run_attempt"] > current["run_attempt"]:
                    break
                time.sleep(5)
            else:
                raise ValueError("rebuild did not start")
        if refs.get(ref) != sha:
            call("git", "push", "--no-follow-tags", "origin", f"{sha}:{ref}")
        rid = wait_run(lambda: candidate(REPO, sha, v), args.retry_failed)
        approved = seal(rid, sha, v)
        integrate(sha, tag, branch, base, dev, upstream, rid, approved)
    wait_run(
        lambda: (
            published_run("main", recovery) if recovery else published_run(tag, sha)
        ),
        args.retry_failed,
    )
    item = api("releases/tags/" + tag)
    require(not item["draft"] and len(item["assets"]) == 6, "release incomplete")
    if remote().get(ref) == sha:
        call(
            "git", "push", "--force-with-lease=" + ref + ":" + sha, "origin", ":" + ref
        )
    print(item["html_url"])


def main():
    parser = argparse.ArgumentParser()
    sub = parser.add_subparsers(dest="command", required=True)
    prep = sub.add_parser("prepare")
    prep.add_argument(
        "--notes",
        type=Path,
        required=True,
        help="English release notes: one '- ' Markdown bullet per line, no heading",
    )
    prep.add_argument("--pick", nargs="+", required=True)
    prep.add_argument("--bump", choices=["patch", "minor", "major"], required=True)
    again = sub.add_parser("resume")
    again.add_argument("version")
    for p in (prep, again):
        p.add_argument("--publish", action="store_true")
        retry = p.add_mutually_exclusive_group()
        retry.add_argument("--retry-failed", action="store_true")
        retry.add_argument(
            "--rebuild",
            action="store_true",
            help="rebuild expired pre-tag artifacts and repeat all gates",
        )
    sub.add_parser("status")
    args = parser.parse_args()
    if args.command == "status":
        print(json.dumps(remote(), indent=2))
        call("gh", "run", "list", "--limit", "12")
        call("gh", "release", "list", "--limit", "5")
        return
    v = prepare(args) if args.command == "prepare" else args.version.removeprefix("v")
    require(re.fullmatch(r"\d+\.\d+\.\d+", v), "invalid version")
    if args.publish:
        resume(v, args)
    elif args.command == "resume":
        parser.error("resume requires --publish")


if __name__ == "__main__":
    main()
