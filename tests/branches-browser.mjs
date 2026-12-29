import { localBrowser } from "./local-browser.mjs";
import { execFileSync } from "node:child_process";
import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import assert from "node:assert/strict";
await localBrowser(async ({ cwd, page, l, click }) => {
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
        encoding: "utf8",
        env: { PATH: "/usr/bin", HOME: cwd, GIT_CONFIG_NOSYSTEM: "1" },
      },
    ).trim();
  git("init", "-qb", "main");
  await writeFile(join(cwd, "notes.txt"), "start\n");
  git("add", ".");
  git("commit", "-qm", "初始化");
  git("branch", "baseline");
  await writeFile(join(cwd, "notes.txt"), "changed\n");
  git("commit", "-qam", "更新笔记", "-m", "提交详情内容");
  await click("变更");
  const action = (name) =>
    page.getByRole("button", { name, exact: true }).click();
  const option = async (name) => {
    await action("查看分支");
    await page.getByRole("option", { name, exact: true }).click();
  };
  await action("Git");
  await action("分支与历史");
  await action("提交历史");
  await l(".git-log").getByText("更新笔记", { exact: true }).click();
  await page.getByText(/提交详情内容/).waitFor();
  await action("M · notes.txt");
  await l(".git-log .patch .plus").filter({ hasText: "changed" }).waitFor();
  await option("baseline");
  await action("比较当前分支");
  await action("M · notes.txt");
  await l(".git-comparison .patch .plus")
    .filter({ hasText: "start" })
    .waitFor();
  const apply = async (name, dest) => {
    await action(name);
    if (dest) await page.getByLabel("新分支名称").fill(dest);
    await action("确认 " + name);
    await l(".branch-panel [role=status]")
      .filter({ hasText: name + " 完成" })
      .waitFor();
  };
  await apply("新建分支", "feature/ui");
  await apply("切换分支");
  assert.equal(git("branch", "--show-current"), "feature/ui");
  await apply("重命名分支", "feature/rename");
  assert.equal(git("branch", "--show-current"), "feature/rename");
  await option("main");
  await apply("切换分支");
  await option("feature/rename");
  await apply("删除分支");
  assert.equal(git("branch", "--list", "feature/rename"), "");
  console.log(
    "branch create/switch/rename/delete, history, commit details and comparison OK",
  );
});
