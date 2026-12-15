import test from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtemp, mkdir, writeFile, readFile, rm } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
test("local branch lifecycle, tracking config, merge guard, history and path filtering", async (t) => {
  const dir = await mkdtemp(join(tmpdir(), "webui-refs-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const cwd = join(dir, "repo");
  process.env.CODEX_HOME = join(dir, "home");
  await mkdir(process.env.CODEX_HOME, { mode: 0o700 });
  await mkdir(cwd);
  const { change, resolveProject } = await import("../apps/bff/projects.mts");
  const { branches, branchAction, compare, history } =
    await import("../apps/bff/branches.mts");
  const git = (...args) =>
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
        cwd,
        env: { PATH: "/usr/bin", HOME: dir, GIT_CONFIG_NOSYSTEM: "1" },
        encoding: "utf8",
      },
    ).trim();
  git("init", "-qb", "main");
  await change(cwd, "add", await resolveProject(cwd));
  await writeFile(join(cwd, "a b"), "base");
  await writeFile(join(cwd, ".env.local"), "redacted");
  git("add", ".");
  git("commit", "-qm", "initial");
  const base = git("rev-parse", "HEAD");
  const initial = await compare({ cwd, tip: base });
  assert.deepEqual(initial.files, [{ path: "a b", status: "A" }]);
  assert(initial.hidden);
  await assert.rejects(
    compare({ cwd, tip: base, path: ".env.local" }),
    /受保护/,
  );
  const action = async (op, source, destination) =>
    branchAction({
      cwd,
      op,
      source: "refs/heads/" + source,
      destination,
      expected: (await branches(cwd)).expected,
    });
  const stale = await branches(cwd);
  await action("create", "main", "feature");
  await assert.rejects(
    branchAction({
      cwd,
      op: "switch",
      source: "refs/heads/feature",
      expected: stale.expected,
    }),
    /已变化/,
  );
  await action("switch", "feature");
  git("config", "branch.feature.remote", "origin");
  git("config", "branch.feature.merge", "refs/heads/example");
  git("config", "custom.preserve", "unchanged");
  await action("rename", "feature", "topic/one");
  assert.equal(git("branch", "--show-current"), "topic/one");
  assert.equal(git("config", "branch.topic/one.remote"), "origin");
  await writeFile(join(cwd, "a b"), "next");
  git("commit", "-qam", "next");
  const tip = git("rev-parse", "HEAD");
  const log = await history({ cwd, tip });
  assert.deepEqual(
    log.commits.map((c) => c.subject),
    ["next", "initial"],
  );
  assert.deepEqual((await compare({ cwd, base, tip })).files, [
    { status: "M", path: "a b" },
  ]);
  assert.match((await compare({ cwd, base, tip, path: "a b" })).text, /\+next/);
  await writeFile(join(cwd, "a b"), "unsaved");
  await assert.rejects(action("switch", "main"), /覆盖/);
  assert.equal(await readFile(join(cwd, "a b"), "utf8"), "unsaved");
  await writeFile(join(cwd, "a b"), "next");
  await action("switch", "main");
  await assert.rejects(action("delete", "topic/one"));
  git("merge", "-q", "--ff-only", "topic/one");
  await action("delete", "topic/one");
  assert.equal(git("config", "custom.preserve"), "unchanged");
  assert.equal(git("branch", "--list", "topic/one"), "");
  assert(!git("config", "--list").includes("branch.topic/one"));
});
