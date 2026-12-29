import test from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import {
  mkdtemp,
  mkdir,
  writeFile,
  readFile,
  symlink,
  link,
  rm,
  rename,
  truncate,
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
  const {
    git,
    stage,
    commitPreview,
    commit: record,
  } = await import("../apps/bff/git.mts");
  const { browse, download, findFiles, editFile, editRequest } =
    await import("../apps/bff/files.mts");
  const { change, resolveProject, projects } =
    await import("../apps/bff/projects.mts");
  await t.test(
    "pin capacity, bounded reads, restart, failure and corrupt preferences",
    async () => {
      const file = join(process.env.CODEX_HOME, "webui/thread-pins.json");
      const ids = Array.from({ length: 200 }, () => crypto.randomUUID());
      const seed = JSON.stringify({ version: 1, value: { threadIds: ids } });
      await writeFile(file, seed, { mode: 0o600 });
      const { setPin, pinnedThreads, forgetPins } =
        await import("../apps/bff/thread-pins.mts");
      const lookup = async (id) => ({ id, archived: false });
      await assert.rejects(setPin(crypto.randomUUID(), true, lookup), /200/);
      assert.equal(await setPin(ids[13], true, lookup), false);
      let active = 0,
        peak = 0,
        count = 0;
      const partial = await pinnedThreads(async (id) => {
        count++;
        peak = Math.max(++active, peak);
        await new Promise((resolve) => setImmediate(resolve));
        active--;
        if (id === ids[5]) throw Error("temporary");
        return { id, archived: id === ids[9] };
      });
      assert.equal(peak, 4);
      assert.equal(count, 200);
      assert.deepEqual(
        partial.items.map((x) => x.id),
        ids.filter((_, i) => i !== 5 && i !== 9),
      );
      assert.equal(await readFile(file, "utf8"), seed);
      await forgetPins(ids);
      await Promise.all(ids.slice(0, 3).map((id) => setPin(id, true, lookup)));
      const restart = await import("../apps/bff/thread-pins.mts?restart");
      assert.deepEqual(
        (await restart.pinnedThreads(lookup)).items.map((t) => t.id),
        ids.slice(0, 3).reverse(),
      );
      await writeFile(file, "{");
      await assert.rejects(setPin(ids[3], true, lookup), /外部修改/);
      const broken = await import("../apps/bff/thread-pins.mts?broken");
      await assert.rejects(broken.pinnedThreads(lookup), /损坏/);
      await assert.rejects(broken.setPin(ids[0], true, lookup), /保留原件/);
      assert.equal(await readFile(file, "utf8"), "{");
      await rm(file);
    },
  );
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
  const bytes = (path) => download({ cwd, path });
  await assert.rejects(bytes(name), /确认项目/);
  await change(cwd, "add", await resolveProject(cwd));
  const tree = await browse({ cwd, path: "", mode: "list" });
  assert.deepEqual(
    tree.entries.map((e) => e.name),
    ["src", "binary"],
  );
  assert.equal((await preview(name)).text, "work\n");
  await assert.rejects(preview("link"), /链接/);
  assert.deepEqual(await bytes("binary"), Buffer.from([0, 1]));
  for (const blocked of ["link", ".env.local", "src/../../file"])
    await assert.rejects(bytes(blocked), /链接|受保护/);
  await t.test("downloads are bounded", async () => {
    await write("oversized", "");
    try {
      await truncate(join(cwd, "oversized"), 16 * 1024 * 1024 + 1);
      await assert.rejects(bytes("oversized"), /16 MiB/);
    } finally {
      await rm(join(cwd, "oversized"));
    }
  });
  assert.deepEqual((await findFiles({ cwd, query: "示例 FILE" })).matches, [
    name,
  ]);
  for (const query of [".env", "link", ".git/"])
    assert.deepEqual((await findFiles({ cwd, query })).matches, []);
  await t.test(
    "versioned edits protect outside paths, existing destinations and external changes",
    async () => {
      const edit = (op, path, options = {}) =>
        editFile(editRequest.parse({ cwd, path, op, ...options }));
      const path = "new.txt";
      await edit("create", path);
      const { version } = await preview(path);
      await assert.rejects(edit("create", path), /已存在/);
      await assert.rejects(edit("create", "../escape"), /受保护/);
      await assert.rejects(edit("create", ".env"), /受保护/);
      await symlink(dir, join(cwd, "outside"));
      await assert.rejects(edit("create", "outside/new"), /链接/);
      await edit("save", path, { version, text: "中文\n" });
      await assert.rejects(edit("delete", path, { version }), /版本/);
      const saved = await preview(path);
      await assert.rejects(
        edit("move", path, { version: saved.version, to: name }),
        /已存在/,
      );
      assert.equal((await preview(name)).text, "work\n");
      await write(path, "external");
      await assert.rejects(
        edit("save", path, { version: saved.version, text: "mine" }),
        /版本/,
      );
      const to = "src/moved.txt";
      await edit("move", path, { version: (await preview(path)).version, to });
      assert.equal((await preview(to)).text, "external");
      await assert.rejects(preview(path));
      await edit("delete", to, { version: (await preview(to)).version });
      await assert.rejects(preview(to));
      await rm(join(cwd, "outside"));
    },
  );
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
      const before = await projects();
      const move = (anchorCwd, position = "before") => ({ op: "move", anchorCwd, position });
      assert.deepEqual(await change(cwd, move(cwd)), before);
      await assert.rejects(change(alias, move(cwd)), /项目不存在/);
      await assert.rejects(change(cwd, move(alias)), /目标项目/);
      assert.deepEqual(await change(cwd, move(other, "after")), before);
      assert.deepEqual(await change(cwd, move(other)), [...before].reverse());
      assert.deepEqual(await change(cwd, "down"), before);
      await change(cwd, "up");
      const third = join(dir, "worktree");
      await mkdir(third);
      await change(third, "add", await resolveProject(third), cwd);
      const projectsFile = join(process.env.CODEX_HOME,"webui/projects.json");
      const persisted = async () => JSON.parse(await readFile(projectsFile,"utf8")).value;
      const [linked, main, sibling] = await persisted();
      assert.equal(linked.worktreeOf,cwd);
      await Promise.all([
        change(third,move(other,"after")),
        change(cwd,move(other,"after")),
      ]);
      assert.deepEqual(await persisted(), [sibling,main,linked]);
      const saved = await readFile(projectsFile,"utf8");
      await writeFile(projectsFile,saved+" ");
      await assert.rejects(change(third,move(cwd)),/外部修改/);
      assert.equal(await readFile(projectsFile,"utf8"),saved+" ");
      assert.deepEqual((await projects()).map(p=>p.cwd),[other,cwd,third]);
      await writeFile(projectsFile,saved);
      await change(third, "remove");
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
      await assert.rejects(change(cwd, move(other)), /固定状态/);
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
  await t.test(
    "tracking metadata without enabling repository config",
    async () => {
      const commit = (msg) =>
        run(
          "-c",
          "user.name=Fixture",
          "-c",
          "user.email=fixture@example.invalid",
          "commit",
          "-qm",
          msg,
        );
      run("branch", "-M", "topic");
      commit("base");
      run("remote", "add", "origin", join(dir, "bare.git"));
      run("update-ref", "refs/remotes/origin/main", "HEAD");
      run("branch", "--set-upstream-to=origin/main", "topic");
      run("add", name);
      commit("local");
      const { repo } = await git({ cwd });
      assert.equal(repo.branch, "topic");
      assert.equal(repo.upstream, "origin/main");
      assert.equal(repo.ahead, 1);
      assert.equal(repo.behind, 0);
      assert.equal(repo.head, run("rev-parse", "HEAD").toString().trim());
    },
  );
  await t.test(
    "select hunks, preserve unrelated index entries and reject stale previews",
    async () => {
      const file = "two hunks";
      const base = Array.from(
        { length: 30 },
        (_, i) => "line " + i + "\n",
      ).join("");
      await write(file, base);
      async function apply(path, group, hunk) {
        const { expected } = await patch(path, group);
        assert(expected);
        return stage({ cwd, diff: { path, group }, expected, hunk });
      }
      await apply(file, "new");
      run(
        "-c",
        "user.name=Test",
        "-c",
        "user.email=test@example.invalid",
        "commit",
        "-qm",
        "two",
      );
      await write(name, "unrelated\n");
      run("add", name);
      const first = base.replace("line 0", "first");
      const both = first.replace("line 28", "second");
      await write(file, both);
      await apply(file, "work", 0);
      assert.equal(run("show", ":" + file).toString(), first);
      await apply(file, "work");
      assert.equal(run("show", ":" + file).toString(), both);
      await apply(file, "index", 1);
      assert.equal(run("show", ":" + file).toString(), first);
      await apply(file, "index");
      assert.equal(run("show", ":" + file).toString(), base);
      assert.equal(run("show", ":" + name).toString(), "unrelated\n");
      assert.equal(await readFile(join(cwd, file), "utf8"), both);
      const { expected } = await patch(file, "work");
      await write(file, "later");
      await assert.rejects(
        stage({ cwd, diff: { path: file, group: "work" }, expected }),
        /已变化/,
      );
      assert.equal(run("show", ":" + file).toString(), base);
    },
  );
  await t.test(
    "commit only confirmed staged files; stale index is rejected",
    async () => {
      const { expected, files } = await commitPreview(cwd);
      assert.deepEqual(files, [name]);
      const input = {
        cwd,
        expected,
        message: "保存已选修改",
        name: "Fixture",
        email: "test@example.invalid",
      };
      await write("another.txt", "staged");
      run("add", "another.txt");
      await assert.rejects(record(input), /已改变/);
      run("reset", "-q", "--", "another.txt");
      const { oid } = await record(input);
      assert.equal(run("rev-parse", "HEAD").toString().trim(), oid);
      assert.equal(
        run("log", "-1", "--format=%s").toString().trim(),
        input.message,
      );
      assert.equal(run("diff", "--cached").toString(), "");
      assert.equal(await readFile(join(cwd, "two hunks"), "utf8"), "later");
    },
  );
  await t.test(
    "sidebar-only templates and verified common Git documents",
    async () => {
      const { sidebarPreview } = await import("../apps/bff/files.mts");
      const doc = ".git/local-docs/topic/review.md";
      await mkdir(join(cwd, ".git/local-docs/topic"), { recursive: true });
      await write(doc, "# local review\n");
      await write(".env.example", "NAME=example");
      const list = await browse({ cwd, path: "", mode: "list" }, true);
      assert.deepEqual(
        list.entries.find((item) => item.name === ".env.example"),
        {
          name: ".env.example",
          dir: false,
          readOnly: true,
        },
      );
      assert(!list.entries.some((item) => item.name === ".env.local"));
      assert((await sidebarPreview({ cwd, path: name })).version);
      for (const path of [doc, ".env.example"]) {
        const view = await sidebarPreview({ cwd, path });
        assert(view.readOnly);
        assert.equal(view.version, undefined);
        assert.equal(view.text, await readFile(join(cwd, path), "utf8"));
        await assert.rejects(preview(path), /受保护/);
        await assert.rejects(bytes(path), /受保护/);
        await assert.rejects(
          editFile({ cwd, path, op: "delete", version: "f".repeat(64) }),
          /受保护/,
        );
      }
      for (const path of [
        ".git/config",
        ".git/local-docs/../config",
        ".git/local-docs/.git/config",
        ".git/local-docs/.env",
        ".git/local-docs/key.pem",
        ".git/local-docs/.ssh/key",
        ".env.example/secret",
        ".env.local",
        ".env.example.bak",
        "auth.json",
        "../secrets",
        "sub//file",
        "sub/./file",
        "sub/credentials.txt",
      ])
        await assert.rejects(sidebarPreview({ cwd, path }), /敏感|Git|无效/);
      const linked = join(dir, "linked");
      run("worktree", "add", "--quiet", "--detach", linked, "HEAD");
      await change(linked, "add", await resolveProject(linked));
      assert.equal(
        (await sidebarPreview({ cwd: linked, path: doc })).text,
        "# local review\n",
      );
      const fake = join(dir, "fake");
      await mkdir(fake);
      await writeFile(join(fake, ".git"), await readFile(join(linked, ".git")));
      await change(fake, "add", await resolveProject(fake));
      await assert.rejects(sidebarPreview({ cwd: fake, path: doc }), /不匹配/);
      await change(fake, "remove");
      await change(linked, "remove");
      const outside = join(dir, "outside.md");
      await writeFile(outside, "private");
      await symlink(outside, join(cwd, ".git/local-docs/symlink.md"));
      await link(outside, join(cwd, ".git/local-docs/hardlink.md"));
      for (const file of ["symlink.md", "hardlink.md"]) {
        await assert.rejects(
          sidebarPreview({ cwd, path: ".git/local-docs/" + file }),
          /链接/,
        );
      }
    },
  );
  await t.test(
    "a separate, revocable preview grant is never a project",
    async () => {
      const { sidebarPreview } = await import("../apps/bff/files.mts");
      const { previewRoots } = await import("../apps/bff/preview-roots.mts");
      const session = {};
      const root = join(dir, "output");
      const path = join(root, "note.md");
      await mkdir(root);
      await writeFile(path, "output");
      const before = await projects();
      assert.deepEqual(await sidebarPreview({ path }), { needsAccess: root });
      const ask = () => previewRoots(session, { op: "resolve", cwd: root });
      const grant = async () => ({ op: "add", ...(await ask()) });
      const candidate = await grant();
      await assert.rejects(previewRoots({}, candidate), /已过期/);
      await assert.rejects(
        previewRoots(session, { ...candidate, cwd }),
        /已过期/,
      );
      assert.deepEqual((await previewRoots(session, candidate)).roots, [root]);
      await assert.rejects(previewRoots(session, candidate), /已过期/);
      const view = await sidebarPreview({ path });
      assert.equal(view.text, "output");
      assert(view.readOnly && !view.version);
      assert.deepEqual(await projects(), before);
      assert.deepEqual((await previewRoots(session, { op: "list" })).roots, [
        root,
      ]);
      assert.deepEqual(await sidebarPreview({ path: root + "-2/note.md" }), {
        needsAccess: root + "-2",
      });
      for (const extra of [
        ".env",
        ".config/credentials",
        "secret.key",
        ".git/config",
        "../project/secret",
      ]) {
        await assert.rejects(
          sidebarPreview({ path: root + "/" + extra }),
          /敏感|Git|无效/,
        );
      }
      await assert.rejects(sidebarPreview({ path, cwd: root }), /无效/);
      await assert.rejects(sidebarPreview({ path, readOnly: false }));
      const file = { cwd: root, path: "note.md" };
      await assert.rejects(browse({ ...file, mode: "preview" }), /确认项目/);
      await assert.rejects(download(file), /确认项目/);
      await assert.rejects(
        editFile({ ...file, op: "create", path: "other" }),
        /确认项目/,
      );
      await symlink(root, join(dir, "alias-output"));
      for (const folder of [
        "/",
        "/tmp",
        "/etc/ssl",
        process.env.CODEX_HOME,
        join(dir, "alias-output"),
        join(cwd, ".git"),
        join(cwd, ".config"),
      ]) {
        await assert.rejects(
          previewRoots(session, { op: "resolve", cwd: folder }),
        );
      }
      const stale = await grant();
      await rename(root, root + "-old");
      await mkdir(root);
      await writeFile(path, "different directory");
      await assert.rejects(sidebarPreview({ path }), /更改/);
      await assert.rejects(previewRoots(session, stale), /路径发生变化/);
      await previewRoots(session, await grant());
      assert.equal(
        (await sidebarPreview({ path })).text,
        "different directory",
      );
      assert.deepEqual(
        (await previewRoots(session, { op: "remove", cwd: root })).roots,
        [],
      );
      assert.deepEqual(await sidebarPreview({ path }), { needsAccess: root });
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
