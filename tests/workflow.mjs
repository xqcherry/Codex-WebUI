import test from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtemp, mkdir, writeFile, readFile, rm } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
test("real stash, conflict resolution, merge and rebase continue/abort, snapshot restore and undo", async (t) => {
  const dir = await mkdtemp(join(tmpdir(), "webui-flow-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const cwd = join(dir, "repo");
  process.env.CODEX_HOME = join(dir, "home");
  await mkdir(process.env.CODEX_HOME, { mode: 0o700 });
  await mkdir(cwd);
  const { change, resolveProject } = await import("../apps/bff/projects.mts");
  const { workflow, operate, flowRequest } =
    await import("../apps/bff/workflow.mts");
  const name = "Test",
    email = "test@example.invalid";
  const git = (...args) =>
    execFileSync(
      "/usr/bin/git",
      ["-c", "user.name=" + name, "-c", "user.email=" + email, ...args],
      {
        cwd,
        env: { PATH: "/usr/bin", HOME: dir, GIT_CONFIG_NOSYSTEM: "1" },
        encoding: "utf8",
      },
    ).trim();
  git("init", "-qb", "main");
  await change(cwd, "add", await resolveProject(cwd));
  const path = "notes.txt",
    file = join(cwd, path);
  const put = (s) => writeFile(file, s + "\n");
  const get = () => readFile(file, "utf8");
  const run = async (op, target, more = {}) => {
    const a = flowRequest.parse({ cwd, name, email, op, target, ...more });
    const preview = await operate(a);
    assert(preview.expected);
    return operate({ ...a, expected: preview.expected });
  };
  await put("base");
  git("add", ".");
  git("commit", "-qm", "base");
  await put("stash this");
  await writeFile(join(cwd, "untracked"), "untouched");
  await run("stash", undefined, { message: "my edits" });
  assert.equal(await get(), "base\n");
  assert.match((await workflow(cwd)).stashes[0].title, /my edits/);
  await run("apply", "stash@{0}");
  assert.equal(await get(), "stash this\n");
  const restore = { cwd, op: "restore", target: path };
  const { expected, patch } = await operate(restore);
  assert.match(patch, /stash this/);
  await put("later");
  await assert.rejects(operate({ ...restore, expected }), /已变化/);
  assert.equal(await get(), "later\n");
  await run("restore", path);
  await run("pop", "stash@{0}");
  assert.equal(await get(), "stash this\n");
  await run("stash");
  await run("drop", "stash@{0}");
  assert.equal((await workflow(cwd)).stashes.length, 0);
  await run("stash", undefined, { includeNew: true });
  await assert.rejects(readFile(join(cwd, "untracked")));
  await run("pop", "stash@{0}");
  git("checkout", "-qb", "topic");
  await put("topic");
  git("commit", "-qam", "topic");
  git("checkout", "-q", "main");
  await put("main");
  git("commit", "-qam", "main");
  const main = git("rev-parse", "HEAD");
  for (const op of ["merge", "rebase"]) {
    const result = await run(op, "refs/heads/topic");
    assert.deepEqual(result.conflicts, [path]);
    assert.equal((await workflow(cwd)).current, op);
    await run("abort");
    assert.equal(git("rev-parse", "HEAD"), main);
    assert.equal(await get(), "main\n");
  }
  git("branch", "copy");
  await run("merge", "refs/heads/topic");
  await assert.rejects(
    run("resolve", path, { resolution: "working" }),
    /冲突标记/,
  );
  await run("resolve", path, { resolution: "manual", text: "merged\n" });
  await run("continue");
  assert.equal(await get(), "merged\n");
  assert.equal(git("show", "-s", "--format=%P").split(" ").length, 2);
  git("checkout", "-q", "copy");
  await run("rebase", "refs/heads/topic");
  await run("resolve", path, { resolution: "theirs" });
  assert.equal(await get(), "main\n");
  await run("continue");
  assert.equal(git("rev-parse", "HEAD^"), git("rev-parse", "topic"));
  await run("undo");
  assert.equal(git("rev-parse", "HEAD"), git("rev-parse", "topic"));
  assert.equal(await get(), "main\n");
  assert.match(git("diff", "--cached"), /\+main/);
  assert.equal(await readFile(join(cwd, "untracked"), "utf8"), "untouched");
});
