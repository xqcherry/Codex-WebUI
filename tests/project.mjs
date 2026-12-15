import test from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import {
  mkdtemp,
  mkdir,
  writeFile,
  readFile,
  symlink,
  rm,
  rename,
} from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";

test("registered file tree and isolated Git views", async (t) => {
  const dir = await mkdtemp(join(tmpdir(), "webui-project-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const cwd = join(dir, "project");
  process.env.CODEX_HOME = join(dir, "private");
  await mkdir(process.env.CODEX_HOME, { mode: 0o700 });
  await mkdir(cwd);
  const { git } = await import("../apps/bff/git.mts");
  const { browse, findFiles } = await import("../apps/bff/files.mts");
  const { change, resolveProject, projects } =
    await import("../apps/bff/projects.mts");
  const preview = (path) => browse({ cwd, path, mode: "preview" });
  const patch = (path, group = "new") => git({ cwd, diff: { path, group } });
  const write = (path, data) => writeFile(join(cwd, path), data);
  const run = (...args) =>
    execFileSync("/usr/bin/git", args, {
      cwd,
      env: { PATH: "/usr/bin", HOME: dir, GIT_CONFIG_NOSYSTEM: "1" },
    });
  run("init", "-q");
  const name = "src/示例 file.ts";
  await mkdir(join(cwd, "src"));
  await write(name, "stage\n");
  run("add", name);
  await write(name, "work\n");
  await write(".env.local", "hidden");
  await write("binary", Buffer.from([0, 1]));
  await symlink(name, join(cwd, "link"));
  await assert.rejects(preview(name), /确认项目/);
  await change(cwd, "add", await resolveProject(cwd));
  const tree = await browse({ cwd, path: "", mode: "list" });
  assert.deepEqual(
    tree.entries.map((e) => e.name),
    ["src", "binary"],
  );
  assert.equal((await preview(name)).text, "work\n");
  await assert.rejects(preview("link"), /链接/);
  assert.deepEqual((await findFiles({ cwd, query: "示例 FILE" })).matches, [
    name,
  ]);
  for (const query of [".env", "link", ".git/"])
    assert.deepEqual((await findFiles({ cwd, query })).matches, []);
  await assert.rejects(patch(".env.local"), /受保护/);
  assert.equal((await patch("binary")).binary, true);
  for (const [input, expected] of [
    ["", ""],
    ["a", "+a"],
    ["a\n", "+a"],
    ["\n", "+"],
    ["a\n\n", "+a\n+"],
    ["a\nb\n", "+a\n+b"],
  ]) {
    await write("new", input);
    assert.equal((await patch("new")).text, expected);
  }
  const index = join(cwd, ".git/index");
  const before = await readFile(index);
  const { changes } = await git({ cwd });
  assert.equal(
    changes.some((c) => c.path.startsWith(".env")),
    false,
  );
  assert.deepEqual(
    changes.filter((c) => c.path === name).map((c) => c.group),
    ["index", "work"],
  );
  assert.match((await patch(name, "index")).text, /\+stage/);
  assert.match((await patch(name, "work")).text, /-stage\n\+work/);
  assert.deepEqual(await readFile(index), before);
  await t.test(
    "bounded preview does not split a multibyte character",
    async () => {
      const prefix = "a".repeat(1024 * 1024 - 1);
      await write("large", prefix + "中文");
      const data = await preview("large");
      assert.equal(data.truncated, true);
      assert.equal(data.text.length, prefix.length);
      assert.equal(data.text.endsWith("�"), false);
    },
  );

  await t.test(
    "same-name projects, canonical aliases, ordering and restart",
    async () => {
      const other = join(dir, "other/project"),
        alias = join(dir, "alias");
      await mkdir(other, { recursive: true });
      await writeFile(join(other, "test.txt"), "kept");
      await symlink(cwd, alias);
      assert.deepEqual(await resolveProject(alias), await resolveProject(cwd));
      await change(other, "add", await resolveProject(other));
      await assert.rejects(git({ cwd: other }), /不是标准 Git/);
      await change(cwd, "add", await resolveProject(alias));
      assert.equal((await projects()).length, 2);
      await change(cwd, "up");
      const rows = await change(cwd, "pin");
      assert.deepEqual(
        rows.map(({ cwd, pinned }) => [cwd, pinned]),
        [
          [cwd, true],
          [other, false],
        ],
      );
      const restart = () =>
        JSON.parse(
          execFileSync(
            process.execPath,
            [
              "--input-type=module",
              "-e",
              'import {projects} from "./apps/bff/projects.mts";console.log(JSON.stringify(await projects()))',
            ],
            {
              encoding: "utf8",
              env: {
                HOME: dir,
                CODEX_HOME: process.env.CODEX_HOME,
                PATH: "/usr/bin:/bin",
              },
            },
          ),
        );
      assert.deepEqual(restart(), rows);
      await change(other, "remove");
      assert.deepEqual(restart(), [rows[0]]);
      await assert.rejects(
        browse({ cwd: other, path: "test.txt", mode: "preview" }),
        /确认项目/,
      );
      assert.equal(await readFile(join(other, "test.txt"), "utf8"), "kept");
    },
  );
  const proposal = await resolveProject(cwd);
  await rename(cwd, join(dir, "old"));
  await mkdir(cwd);
  await assert.rejects(preview(name), /确认项目/);
  await assert.rejects(git({ cwd }), /确认项目/);
  await assert.rejects(change(cwd, "add", proposal), /路径发生变化/);
  assert.equal((await projects())[0].available, false);
});
