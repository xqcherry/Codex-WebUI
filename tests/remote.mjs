import test from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtemp, mkdir, writeFile, readFile, rm } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
test("confirmed sync stays on selected branch, preserves changes, refuses stale or divergent operations", async (t) => {
  const dir = await mkdtemp(join(tmpdir(), "webui-sync-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const cwd = join(dir, "work"),
    bare = join(dir, "test remote.git"),
    other = join(dir, "peer");
  process.env.CODEX_HOME = join(dir, "home");
  await mkdir(process.env.CODEX_HOME, { mode: 0o700 });
  const { change, resolveProject } = await import("../apps/bff/projects.mts");
  const { remoteList, syncRemote } = await import("../apps/bff/remote.mts");
  const git = (repo, ...args) =>
    execFileSync(
      "/usr/bin/git",
      [
        "-c",
        "user.name=Test",
        "-c",
        "user.email=test@example.invalid",
        ...args,
      ],
      {
        cwd: repo,
        env: { PATH: "/usr/bin", HOME: dir, GIT_CONFIG_NOSYSTEM: "1" },
        encoding: "utf8",
      },
    ).trim();
  git(dir, "init", "--bare", "-qb", "main", bare);
  git(dir, "init", "-qb", "topic", cwd);
  await change(cwd, "add", await resolveProject(cwd));
  git(cwd, "remote", "add", "origin", bare);
  git(
    cwd,
    "remote",
    "add",
    "unusable",
    "https://hidden:pass@example.invalid/repo.git",
  );
  await writeFile(join(cwd, "local"), "base");
  git(cwd, "add", "local");
  git(cwd, "commit", "-qm", "base");
  async function request(op) {
    const list = await remoteList(cwd);
    assert(!JSON.stringify(list).includes("hidden"));
    const item = list.remotes.find((r) => r.name === "origin");
    return {
      op,
      cwd,
      remote: item.name,
      branch: "main",
      expected: item.expected,
    };
  }
  const stale = await request("push");
  git(cwd, "commit", "-qm", "second", "--allow-empty");
  await assert.rejects(syncRemote(stale), /已变化/);
  await writeFile(join(cwd, "local"), "unselected");
  git(bare, "config", "receive.denyDeletes", "true");
  await assert.rejects(syncRemote(await request("push")), /策略/);
  git(bare, "config", "--unset", "receive.denyDeletes");
  await syncRemote(await request("push"));
  assert.equal(git(bare, "rev-parse", "main"), git(cwd, "rev-parse", "HEAD"));
  git(dir, "clone", "-q", bare, other);
  await writeFile(join(other, "incoming"), "peer");
  git(other, "add", "incoming");
  git(other, "commit", "-qm", "from peer");
  git(other, "push", "-q");
  const peer = git(other, "rev-parse", "HEAD");
  await assert.rejects(syncRemote(await request("push")), /远端更新/);
  assert.equal((await syncRemote(await request("fetch"))).head, peer);
  assert.notEqual(git(cwd, "rev-parse", "HEAD"), peer);
  assert.equal((await syncRemote(await request("pull"))).head, peer);
  assert.equal(await readFile(join(cwd, "local"), "utf8"), "unselected");
  assert.equal(await readFile(join(cwd, "incoming"), "utf8"), "peer");
  git(other, "commit", "-qm", "other", "--allow-empty");
  git(other, "push", "-q");
  git(cwd, "commit", "-qm", "different", "--allow-empty");
  const local = git(cwd, "rev-parse", "HEAD");
  await assert.rejects(syncRemote(await request("pull")), /分叉/);
  assert.equal(git(cwd, "rev-parse", "HEAD"), local);
  assert.equal(git(bare, "rev-parse", "main"), git(other, "rev-parse", "HEAD"));
});
