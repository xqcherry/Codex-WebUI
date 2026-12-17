"""Promote a verified candidate without running any builds."""

import json
import os
import subprocess
import tempfile
from pathlib import Path
from urllib.parse import urlencode

from bundle import IMAGES, NATIVE, digest, manifest, require, version
from notes import validate


def output(*args):
    return subprocess.check_output(args, text=True).strip()


def api(path, *args):
    return json.loads(output("gh", "api", "repos/{owner}/{repo}/" + path, *args))


def candidate(repo, sha, v):
    query = urlencode({"branch": "release/" + v, "head_sha": sha, "per_page": 100})
    rows = api("actions/runs?" + query)["workflow_runs"]
    return next(
        (
            r
            for r in rows
            if r["path"] == ".github/workflows/candidate.yml"
            and r["event"] in ("push", "workflow_dispatch")
            and r["head_repository"]["full_name"] == repo
            and r["head_sha"] == sha
            and r["head_branch"] == "release/" + v
        ),
        None,
    )


def download(repo, root, sha, v):
    run = candidate(repo, sha, v)
    require(
        run and run["conclusion"] == "success",
        "no successful candidate for release SHA",
    )
    rid = str(run["id"])
    artifacts = api(f"actions/runs/{rid}/artifacts")["artifacts"]
    expected = {
        "seal",
        *(f"native-{a}" for a in NATIVE),
        *(f"image-{a}" for a in IMAGES),
    }
    require(
        {a["name"] for a in artifacts if not a["expired"]} == expected,
        "missing or expired artifacts",
    )
    subprocess.run(["gh", "run", "download", rid, "--dir", root], check=True)
    data = manifest(root, sha, rid)
    require(
        data == json.loads((root / "seal/manifest.json").read_text()),
        "candidate digest mismatch",
    )
    return data


def assets(root, v):
    files = {}
    for arch in NATIVE:
        folder = root / f"native-{arch}"
        for ext in (".tar.gz", ".tar.gz.sha256"):
            name = f"codex-webui-{v}-linux-{arch}{ext}"
            files[name] = folder / name
    files["install-codex-webui.sh"] = root / "native-x64/install-codex-webui.sh"
    files["compose.yaml"] = Path("compose.release.yaml")
    return files


def registry(ref):
    proc = subprocess.run(
        ["docker", "buildx", "imagetools", "inspect", "--raw", ref],
        text=True,
        capture_output=True,
        check=False,
    )
    if proc.returncode:
        if (
            "not found" in proc.stderr.lower()
            or "manifest unknown" in proc.stderr.lower()
        ):
            return None
        raise RuntimeError(proc.stderr)
    return json.loads(proc.stdout)


def publish_images(root, data):
    image = "ghcr.io/" + os.environ["GITHUB_REPOSITORY"].lower()
    tag = image + ":" + data["version"]
    sources = []
    for arch in IMAGES:
        ref = f"{tag}-{arch}"
        remote = registry(ref)
        if remote is None:
            subprocess.run(
                ["docker", "load", "-i", root / f"image-{arch}/image.tar.gz"],
                check=True,
            )
            subprocess.run(
                ["docker", "tag", "codex-webui:candidate-" + arch, ref], check=True
            )
            subprocess.run(["docker", "push", ref], check=True)
            remote = registry(ref)
        require(
            remote and remote["config"]["digest"] == data["images"][arch],
            f"image conflict: {ref}",
        )
        sources.append(ref)
    index = registry(tag)
    if index is None:
        subprocess.run(
            ["docker", "buildx", "imagetools", "create", "-t", tag, *sources],
            check=True,
        )
        index = registry(tag)
    entries = index["manifests"]
    require(
        len(entries) == len(IMAGES)
        and {m["platform"]["architecture"] for m in entries} == set(IMAGES),
        "wrong platforms",
    )
    for m in entries:
        arch = m["platform"]["architecture"]
        require(
            m["platform"]["os"] == "linux"
            and registry(image + "@" + m["digest"])["config"]["digest"]
            == data["images"][arch],
            "index conflict",
        )


def release(tag):
    return next((r for r in api("releases?per_page=100") if r["tag_name"] == tag), None)


def pending(item, notes, files):
    require(
        item["body"].strip() == notes.strip() and not item["prerelease"],
        "release notes or type conflict",
    )
    missing = dict(files)
    for asset in item["assets"]:
        name = asset["name"]
        require(
            name in missing
            and asset["state"] == "uploaded"
            and asset["digest"] == "sha256:" + digest(missing[name]),
            f"asset conflict: {name}",
        )
        del missing[name]
    return missing


def publish_release(tag, notes, files):
    item = release(tag)
    if item is None:
        subprocess.run(
            [
                "gh",
                "release",
                "create",
                tag,
                "--verify-tag",
                "--draft",
                "--title",
                tag,
                "--notes-file",
                f".github/releases/{tag}.md",
            ],
            check=True,
        )
        item = release(tag)
    missing = pending(item, notes, files)
    require(item["draft"] or not missing, "incomplete public release")
    if item["draft"]:
        for name, path in missing.items():
            if path.name != name:
                import shutil

                path = Path(
                    shutil.copyfile(path, files["install-codex-webui.sh"].parent / name)
                )
            subprocess.run(["gh", "release", "upload", tag, path], check=True)
        require(not pending(release(tag), notes, files), "draft incomplete")
        subprocess.run(
            ["gh", "release", "edit", tag, "--draft=false", "--latest"], check=True
        )
    final = release(tag)
    require(
        not final["draft"] and not pending(final, notes, files),
        "release verification failed",
    )


def check_recovery_tree(sha, head):
    # A manual recovery may repair delivery tooling, never change product inputs.
    subprocess.run(["git", "merge-base", "--is-ancestor", sha, head], check=True)
    changed = set(
        output("git", "diff", "--name-only", "--no-renames", sha, head).splitlines()
    )
    require(
        changed
        <= {
            ".github/workflows/release.yml",
            "scripts/pipeline/promote.py",
            "scripts/pipeline/release.py",
            "scripts/pipeline/public.sh",
            "tests/pipeline.py",
        },
        "main differs from the tagged release outside delivery tooling",
    )


def tagged_commit(tag, notes):
    # actions/checkout can replace the local annotated ref with its peeled commit.
    obj = api("git/ref/tags/" + tag)["object"]
    require(obj["type"] == "tag", "expected annotated release tag")
    annotation = api("git/tags/" + obj["sha"])
    require(
        annotation["tag"] == tag
        and annotation["object"]["type"] == "commit"
        and annotation["message"].strip() == notes.strip(),
        "tag identity or notes differ",
    )
    return annotation["object"]["sha"]


def promote():
    repo = os.environ["GITHUB_REPOSITORY"]
    head = output("git", "rev-parse", "HEAD")
    tag = "v" + version()
    notes = validate(Path(f".github/releases/{tag}.md").read_text())
    sha = tagged_commit(tag, notes)
    require(api("commits/main")["sha"] == head, "main changed")
    if os.environ["GITHUB_REF"] == "refs/heads/main":
        require(
            os.environ["GITHUB_EVENT_NAME"] == "workflow_dispatch",
            "manual recovery only",
        )
        check_recovery_tree(sha, head)
    else:
        require(
            os.environ["GITHUB_REF"] == "refs/tags/" + tag and sha == head,
            "not the tagged main commit",
        )
    with Path(os.environ["GITHUB_OUTPUT"]).open("a") as outputs:
        print(f"tag={tag}\ncommit={sha}", file=outputs)
    with tempfile.TemporaryDirectory() as folder:
        root = Path(folder)
        data = download(repo, root, sha, version())
        publish_images(root, data)
        publish_release(tag, notes, assets(root, version()))


if __name__ == "__main__":
    promote()
