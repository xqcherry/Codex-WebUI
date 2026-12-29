"""Promote a verified candidate without running any builds."""

import json
import math
import os
import re
import subprocess
import tempfile
import time
from email.utils import parsedate_to_datetime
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


BACKOFF = (1, 2, 4, 8, 16, 30)
STAGE_TIMEOUT = 120


class Retry(Exception):
    def __init__(self, reason, delay=0):
        super().__init__(reason)
        self.delay = delay


def retry_after(headers):
    value = headers.get("retry-after", "0")
    if value.isdigit():
        return int(value)
    try:
        return max(0, math.ceil(parsedate_to_datetime(value).timestamp() - time.time()))
    except (ValueError, TypeError, OverflowError):
        return 0


def read_release(path, deadline):
    remaining = deadline - time.monotonic()
    if remaining <= 0:
        raise Retry("read deadline reached")
    try:
        proc = subprocess.run(
            ["gh", "api", "--include", "repos/{owner}/{repo}/" + path],
            text=True,
            capture_output=True,
            timeout=min(20, remaining),
            check=False,
        )
    except (subprocess.TimeoutExpired, ConnectionError):
        raise Retry("connection interrupted") from None
    # Do not echo raw CLI errors, headers or signed URLs.
    head, _, body = proc.stdout.replace("\r\n", "\n").partition("\n\n")
    status = re.match(r"HTTP/\S+ (\d+)", head)
    if not status:
        # Some gh versions only report failed HTTP responses on stderr.
        failure = re.search(r"\(HTTP (\d{3})\)", proc.stderr)
        if failure:
            status = failure
    if not status:
        if re.search(
            r"timeout|timed out|connection (reset|refused)|\bEOF\b|temporary failure|no such host|TLS handshake|network is unreachable",
            proc.stderr,
            re.IGNORECASE,
        ):
            raise Retry("network error")
        raise ValueError("GitHub release query failed; check gh authentication")
    code = int(status[1])
    headers = {
        k.lower(): v.strip()
        for k, v in (
            line.split(":", 1) for line in head.splitlines()[1:] if ":" in line
        )
    }
    if code == 404 and not path.startswith("releases?"):
        return None
    if code in (408, 429, 500, 502, 503, 504):
        raise Retry(f"HTTP {code}", retry_after(headers))
    require(code == 200 and not proc.returncode, f"release query failed: HTTP {code}")
    return json.loads(body)


def release(tag, deadline):
    # The tag endpoint omits drafts. Never infer absence from a failed list.
    page = 1
    matches = []
    while True:
        rows = read_release(f"releases?per_page=100&page={page}", deadline)
        require(isinstance(rows, list), "invalid release list")
        matches.extend(r for r in rows if r["tag_name"] == tag)
        require(len(matches) <= 1, "duplicate releases for tag")
        if len(rows) < 100:
            return matches[0] if matches else None
        page += 1


class Release:
    def __init__(self, tag):
        self.tag = tag
        self.id = None

    def wait(self, stage, check=None, *, optional=False, public_tag=False):
        deadline = time.monotonic() + STAGE_TIMEOUT
        waited = 0
        for attempt in range(1, len(BACKOFF) + 2):
            try:
                if public_tag:
                    item = read_release("releases/tags/" + self.tag, deadline)
                elif self.id is None:
                    item = release(self.tag, deadline)
                else:
                    item = read_release(f"releases/{self.id}", deadline)
                if time.monotonic() >= deadline:
                    raise Retry("read deadline reached")
                if item is None:
                    if optional:
                        return None
                    raise Retry("release not visible")
                require(item.get("tag_name") == self.tag, "release tag conflict")
                rid = item.get("id")
                require(
                    type(rid) is int and rid > 0 and self.id in (None, rid),
                    "release ID conflict",
                )
                require(
                    type(item.get("draft")) is bool and item.get("prerelease") is False,
                    "release type conflict",
                )
                if self.id is None:
                    self.id = rid
                    print(
                        f"[release] {self.tag} visible, release ID: {rid}", flush=True
                    )
                if check:
                    check(item)
                return item
            except Retry as error:
                reason = str(error)
                if attempt > len(BACKOFF):
                    break
                delay = max(BACKOFF[attempt - 1], error.delay)
                if time.monotonic() + delay >= deadline:
                    break
                print(
                    f"[release] {self.tag} {stage}: {reason}, retry {attempt}/{len(BACKOFF)} in {delay}s",
                    flush=True,
                )
                time.sleep(delay)
                waited += delay
        raise TimeoutError(
            f"[release] {self.tag} ID={self.id or 'unknown'} {stage} timed out: "
            f"{attempt} attempts, waited {waited}s, {reason}; "
            f"recover: python3 scripts/pipeline/release.py resume {self.tag} --publish --retry-failed"
        )


def pending(item, notes, expected):
    require(
        (item.get("body") or "").strip() == notes.strip() and not item["prerelease"],
        "release notes or type conflict",
    )
    missing = dict(expected)
    uploading = []
    for asset in item["assets"]:
        name = asset["name"]
        require(name in missing, "unknown or duplicate release asset")
        checksum = missing.pop(name)
        if asset["state"] in ("starter", "uploading"):
            uploading.append(name)
        else:
            require(
                asset["state"] == "uploaded" and asset.get("digest") == checksum,
                f"asset conflict: {name}",
            )
    # Inspect every asset for hard conflicts before retrying a partial snapshot.
    if uploading:
        raise Retry("upload pending: " + ", ".join(uploading))
    return missing


def write_once(*cmd):
    try:
        subprocess.run(cmd, check=True, capture_output=True)
    except subprocess.CalledProcessError as exc:
        if re.search(
            rb"HTTP (?:401|403)\b|authentication failed|permission denied",
            exc.stderr or b"",
            re.IGNORECASE,
        ):
            raise ValueError("release write denied") from None
    except (ConnectionError, subprocess.TimeoutExpired):
        pass
    else:
        return True
    print("[release] Write outcome uncertain; checking remote state", flush=True)
    return False


def publish_release(tag, notes, files):
    remote = Release(tag)
    expected = {name: "sha256:" + digest(path) for name, path in files.items()}

    def inspect(item):
        missing = pending(item, notes, expected)
        if not item["draft"] and missing:
            raise Retry("public assets missing: " + ", ".join(missing))

    def complete(item):
        missing = pending(item, notes, expected)
        if missing:
            raise Retry(
                f"verified {len(files) - len(missing)}/{len(files)}; missing: "
                + ", ".join(missing)
            )

    def published(item):
        complete(item)
        if item["draft"]:
            raise Retry("still a draft")

    item = remote.wait("lookup", inspect, optional=True)
    if item is None:
        if write_once(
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
        ):
            print(f"[release] Created draft {tag}", flush=True)
        item = remote.wait("draft", inspect)
        require(item["draft"], "expected draft")
    if item["draft"]:
        for name in pending(item, notes, expected):
            # Pin mutations too: never resolve a possibly replaced draft by tag.
            url = (
                f"https://uploads.github.com/repos/{{owner}}/{{repo}}/releases/{remote.id}/assets?"
                + urlencode({"name": name})
            )
            if not write_once(
                "gh",
                "api",
                url,
                "--method",
                "POST",
                "-H",
                "Content-Type: application/octet-stream",
                "--input",
                files[name],
            ):

                def accepted(snapshot, name=name):
                    require(snapshot["draft"], "unexpected publication")
                    if name in pending(snapshot, notes, expected):
                        raise Retry(f"upload not visible: {name}")

                remote.wait("upload", accepted)
        item = remote.wait("assets", complete)
        print("[release] All asset checksums verified", flush=True)
        if item["draft"]:
            write_once(
                "gh",
                "api",
                f"repos/{{owner}}/{{repo}}/releases/{remote.id}",
                "--method",
                "PATCH",
                "-F",
                "draft=false",
                "-f",
                "make_latest=true",
            )
    remote.wait("publication", published)
    print(f"[release] {tag} published successfully", flush=True)


def public_release(tag, notes):
    names = set(assets(Path("."), tag.removeprefix("v")))

    def visible(item):
        require(
            (item.get("body") or "").strip() == notes.strip(), "release notes conflict"
        )
        missing = names.copy()
        for asset in item["assets"]:
            require(asset["name"] in missing, "unknown or duplicate release asset")
            missing.remove(asset["name"])
        if (
            item["draft"]
            or missing
            or any(a["state"] != "uploaded" for a in item["assets"])
        ):
            raise Retry("public release or uploads not yet visible")

    return Release(tag).wait("public tag", visible, public_tag=True)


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
