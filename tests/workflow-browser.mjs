import { localBrowser } from "./local-browser.mjs";
import { execFileSync } from "node:child_process";
import { writeFile, readFile } from "node:fs/promises";
import { join } from "node:path";
import assert from "node:assert/strict";
await localBrowser(async ({ cwd, page, l, click }) => {
  const git = (...args) =>
    execFileSync("/usr/bin/git", args, {
      cwd,
      encoding: "utf8",
      env: { PATH: "/usr/bin", HOME: cwd, GIT_CONFIG_NOSYSTEM: "1" },
    }).trim();
  const file = join(cwd, "notes");
  git("init", "-qb", "main");
  git("config", "user.name", "Test");
  git("config", "user.email", "test@example.invalid");
  await writeFile(file, "base\n");
  git("add", ".");
  git("commit", "-qm", "initial");
  git("checkout", "-qb", "topic");
  await writeFile(file, "topic\n");
  git("commit", "-qam", "topic");
  git("checkout", "-q", "main");
  await writeFile(file, "main\n");
  git("commit", "-qam", "main");
  const main = git("rev-parse", "HEAD");
  await writeFile(file, "unsaved\n");
  await click("变更");
  await page.getByRole("button", { name: "Git", exact: true }).click();
  const panel = l(".workflow"),
    action = (name) => panel.getByRole("button", { name, exact: true }).click();
  await action("储藏、合并与恢复");
  await panel.getByLabel("储藏说明").fill("local work");
  const run = async (name) => {
    await action(name);
    await action("确认 " + name);
    await panel.getByText(name + " 完成", { exact: true }).waitFor();
  };
  await run("储藏修改");
  assert.equal(await readFile(file, "utf8"), "main\n");
  await run("弹出储藏");
  assert.equal(await readFile(file, "utf8"), "unsaved\n");
  await action("恢复");
  await action("请选择文件");
  await panel.getByRole("option", { name: "notes", exact: true }).click();
  await action("恢复文件");
  await panel.locator(".patch .plus").filter({ hasText: "unsaved" }).waitFor();
  await writeFile(file, "updated\n");
  await action("确认 恢复文件");
  await panel.getByRole("alert").filter({ hasText: "已变化" }).waitFor();
  assert.equal(await readFile(file, "utf8"), "updated\n");
  await action("返回");
  await action("恢复文件");
  await action("确认 恢复文件");
  await panel.getByText("恢复文件 完成").waitFor();
  await action("整合");
  for (const op of ["变基", "合并"]) {
    await action(op);
    await action("确认 " + op);
    await panel.getByText(/发生冲突/).waitFor();
    if (op === "变基") {
      await run("中止操作");
      assert.equal(git("rev-parse", "HEAD"), main);
    } else {
      await action("手动合并");
      const editor = page.getByLabel("冲突处理结果");
      assert.match(await editor.inputValue(), /<<<<<<< /);
      await editor.fill("resolved\n");
      await action("确认 解决冲突");
      await run("继续操作");
      assert.equal(git("show", "HEAD:notes"), "resolved");
      assert.equal(git("show", "-s", "--format=%P").split(" ").length, 2);
    }
  }
  console.log(
    "UI stash, pop, stale restore protection, rebase abort and merge conflict resolution OK",
  );
});
