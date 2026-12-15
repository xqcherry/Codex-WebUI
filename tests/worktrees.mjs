import test from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtemp, mkdir, writeFile, readFile, rm } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
test("linked Git metadata requires registered main root, checked backlink and independent index", async (t) => {
  const dir = await mkdtemp(join(tmpdir(), "webui-trees-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const main = join(dir, "repo"),
    cwd = join(dir, "linked");
  process.env.HOME = dir;
  process.env.CODEX_HOME = join(dir, "home");
  await mkdir(process.env.CODEX_HOME, { mode: 0o700 });
  await mkdir(main);
  const { change, resolveProject } = await import("../apps/bff/projects.mts");
  const { git, stage, commit, commitPreview } =
    await import("../apps/bff/git.mts");
  const name = "Test",
    email = "test@example.invalid";
  const run = (cwd, ...args) =>
    execFileSync(
      "/usr/bin/git",
      ["-c", "user.name=" + name, "-c", "user.email=" + email, ...args],
      {
        cwd,
        env: { PATH: "/usr/bin", HOME: dir, GIT_CONFIG_NOSYSTEM: "1" },
        encoding: "utf8",
      },
    ).trim();
  run(main, "init", "-qb", "main");
  await writeFile(join(main, "notes"), "base\n");
  run(main, "add", ".");
  run(main, "commit", "-qm", "base");
  run(main, "worktree", "add", "-qb", "linked", cwd);
  const grant = async (path) => change(path, "add", await resolveProject(path));
  await grant(cwd);
  await assert.rejects(git({ cwd }), /确认项目/);
  await grant(main);
  const spoof = join(dir, "spoof");
  await mkdir(spoof);
  await grant(spoof);
  await writeFile(join(spoof, ".git"), await readFile(join(cwd, ".git")));
  await assert.rejects(git({ cwd: spoof }), /关联不匹配/);
  const base = run(main, "rev-parse", "HEAD");
  await writeFile(join(cwd, "notes"), "linked-only\n");
  await writeFile(join(main, "notes"), "main-only\n");
  run(main, "add", "notes");
  const index = await readFile(join(main, ".git/index"));
  assert.equal((await git({ cwd })).repo.branch, "linked");
  const diff = { path: "notes", group: "work" };
  await stage({ cwd, diff, expected: (await git({ cwd, diff })).expected });
  const { expected } = await commitPreview(cwd);
  const { oid } = await commit({
    cwd,
    expected,
    name,
    email,
    message: "linked",
  });
  assert.equal(run(cwd, "rev-parse", "HEAD"), oid);
  assert.equal(run(main, "rev-parse", "HEAD"), base);
  assert.equal(run(main, "show", ":notes"), "main-only");
  assert.equal(run(cwd, "show", "HEAD:notes"), "linked-only");
  assert.deepEqual(await readFile(join(main, ".git/index")), index);
  assert.equal(run(cwd, "status", "--porcelain"), "");
});
