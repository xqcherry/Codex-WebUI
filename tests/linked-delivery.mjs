import { pickChoice } from "./choice-menu.mjs";
// One local browser session: create both worktrees, edit, build, commit and push.
// git CLI calls below only seed the isolated repository and independently verify results.
import { localBrowser } from "./local-browser.mjs";
import { execFileSync } from "node:child_process";
import { writeFile, readFile } from "node:fs/promises";
import { join, relative } from "node:path";
import { setTimeout as wait } from "node:timers/promises";
import assert from "node:assert/strict";

export async function develop({ page, cwd, l, click }) {
  const bare = join(cwd, "..", "remote.git");
  const git = (...args) =>
    execFileSync(
      "/usr/bin/git",
      [
        "-c",
        "user.name=Local",
        "-c",
        "user.email=test@example.invalid",
        ...args,
      ],
      {
        cwd,
        encoding: "utf8",
        env: { PATH: "/usr/bin", HOME: cwd, GIT_CONFIG_NOSYSTEM: "1" },
      },
    ).trim();
  git("init", "-qb", "main");
  git("init", "--bare", "-q", "-b", "main", bare);
  git("remote", "add", "origin", bare);
  await writeFile(join(cwd, ".gitignore"), "out.mjs\nwatching\n");
  await writeFile(join(cwd, "value.ts"), "export const value: number = 0;\n");
  await writeFile(
    join(cwd, "build.mjs"),
    `
import {stripTypeScriptTypes} from "node:module";
import {readFileSync,writeFileSync} from "node:fs";
writeFileSync("out.mjs",stripTypeScriptTypes(readFileSync("value.ts","utf8")));
const {value}=await import("./out.mjs");
writeFileSync("watching",String(value));
setInterval(()=>writeFileSync("watching",String(value)+":"+Date.now()),200);
`,
  );
  git("add", ".");
  git("commit", "-qm", "base");
  const button = (name) =>
    page.getByRole("button", { name, exact: true }).click();
  const tree = async (name) => {
    await click("工作树与环境");
    await button("新建工作树");
    await pickChoice(
      page,
      page.getByRole("button", { name: "基线分支", exact: true }),
      {
        key: "refs/heads/main",
      },
    );
    await page.getByLabel("新分支名").fill(name);
    await button("预览创建");
    await page.getByText("创建独立工作树").waitFor();
    const path = await l(".trees code").innerText();
    await button("确认创建");
    await l(".trees").waitFor({ state: "hidden" });
    return path;
  };
  const change = async (path, n) => {
    await click("变更");
    await button("文件");
    await l(".file-tree").getByText("value.ts", { exact: true }).click();
    await button("编辑文件");
    const edit = page.getByLabel("文件内容", { exact: true });
    await edit.fill("export const value: number = " + n + ";\n");
    await edit.press("Control+s");
    await edit.waitFor({ state: "hidden" });
    await click("关闭变更面板");
    await click("项目终端");
    await click("新建终端");
    await l(".pty-pane[data-active=true] .xterm-helper-textarea").focus();
    await page.keyboard.type("node build.mjs");
    await page.keyboard.press("Enter");
    for (let i = 0; i < 80; i++) {
      if (
        (
          await readFile(join(path, "watching"), "utf8").catch(() => "")
        ).startsWith(n + ":")
      )
        break;
      await wait(100);
    }
    assert.match(
      await readFile(join(path, "out.mjs"), "utf8"),
      new RegExp("value\\s*= " + n + ";"),
    );
    await click("隐藏终端");
  };
  const a = await tree("feature/a");
  await change(a, 41);
  await click("工作树与环境");
  await l(".trees article")
    .filter({ hasText: "Local · main" })
    .getByText("进入")
    .click();
  const b = await tree("feature/b");
  await change(b, 42);
  const beats = () =>
    Promise.all([a, b].map((path) => readFile(join(path, "watching"), "utf8")));
  const before = await beats();
  await wait(600);
  const after = await beats();
  for (const i of [0, 1]) {
    assert(after[i].startsWith(41 + i + ":"));
    assert.notEqual(after[i], before[i]);
  }
  console.log(
    "two worktrees: concurrent PTY builds tracked distinct source and output",
  );
  await click("变更");
  await button("Git");
  await l("[data-panel=right]").getByTitle("value.ts", { exact: true }).click();
  await l(".patch .plus").filter({ hasText: "42" }).first().waitFor();
  await button(/^暂存\s*整个文件$/);
  await button("准备提交");
  await page.getByLabel("作者姓名").fill("Test");
  await page.getByLabel("作者邮箱").fill("test@example.invalid");
  await page.getByLabel("提交信息").fill("ship B");
  await button("核对提交");
  await button("确认本地提交");
  await page.getByText(/^已提交 [0-9a-f]+$/).waitFor();
  await button("推送");
  await page.getByLabel("远端分支").fill("delivery");
  await button(/^确认\s*推送$/);
  await page.getByText(/推送\s*完成 · origin\/delivery/).waitFor();
  assert.equal(
    git("--git-dir=" + bare, "rev-parse", "delivery"),
    git("rev-parse", "feature/b"),
  );
  assert.equal(
    git("--git-dir=" + bare, "show", "delivery:value.ts"),
    "export const value: number = 42;",
  );
  assert.equal(git("rev-parse", "main"), git("rev-parse", "feature/a"));
  assert.equal(
    (await readFile(join(a, "value.ts"), "utf8")).trim(),
    "export const value: number = 41;",
  );
  assert.equal(git("status", "--porcelain"), "");
  console.log(
    "only B committed and published to disposable origin; A and main preserved",
  );
}

export async function verifyReopen({ page, cwd, click, l }) {
  await l("nav .folder")
    .filter({
      has: page.locator(
        `button[aria-description="~/${relative(process.env.HOME, cwd)}"]`,
      ),
    })
    .getByTitle("新建项目对话")
    .click();
  await click("工作树与环境");
  const tree = (name) => l(".trees article").filter({ hasText: name });
  await tree("feature/b").getByText("进入").waitFor();
  await tree("feature/a").getByText("进入").click();
  await click("变更");
  await page.getByRole("button", { name: "Git", exact: true }).click();
  await l("[data-panel=right]").getByTitle("value.ts", { exact: true }).click();
  await l(".patch .plus").filter({ hasText: "41" }).first().waitFor();
  assert.equal(await l(".patch .plus").filter({ hasText: "42" }).count(), 0);
  console.log(
    "cold reopen: registered worktrees retained, A still shows independent uncommitted diff",
  );
}

if (import.meta.main) await localBrowser(develop);
