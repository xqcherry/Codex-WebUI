import { localBrowser } from "./local-browser.mjs";
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import assert from "node:assert/strict";
import { setTimeout as delay } from "node:timers/promises";

await localBrowser(async ({ cwd, page, click, l }) => {
  const git = (...args) =>
    execFileSync("git", args, {
      cwd,
      env: { HOME: cwd + "/..", PATH: process.env.PATH },
      encoding: "utf8",
    }).trim();
  git("init", "-b", "main");
  writeFileSync(cwd + "/notes", "base");
  git("add", "notes");
  git(
    "-c",
    "user.name=Test",
    "-c",
    "user.email=test@example.invalid",
    "commit",
    "-m",
    "initial",
  );
  const box = page.getByLabel("消息", { exact: true });
  await box.fill("main draft");
  const panel = l(".trees");
  const act = (name) =>
    panel.getByRole("button", { name, exact: true }).click();
  const switcher = () => click("工作树与环境");
  const row = (name) => l(".trees article").filter({ hasText: name });
  async function create(name, command = "") {
    await switcher();
    await panel.getByLabel("基线分支").selectOption("refs/heads/main");
    await panel.getByLabel("新分支名").fill(name);
    await panel.getByLabel(/初始化命令/).fill(command);
    await act("预览创建");
    await panel.getByText("创建独立工作树").waitFor();
    const path = await panel.locator("code").innerText();
    assert(!existsSync(path));
    await act(command ? "确认创建并执行" : "确认创建");
    await panel.waitFor({ state: "detached" });
    assert.equal(readFileSync(path + "/notes", "utf8"), "base");
    return path;
  }
  const log = cwd + "/../tty-dir";
  const a = await create("feature/a", "pwd > " + log);
  for (let i = 0; i < 60 && !existsSync(log); i++) await delay(100);
  assert.equal(readFileSync(log, "utf8").trim(), a);
  assert.equal(await box.inputValue(), "");
  await switcher();
  await row("feature/a")
    .getByText(/请先结束/)
    .waitFor();
  assert(await row("feature/a").getByText("移除工作树").isDisabled());
  await click("关闭");
  await click("结束终端");
  await page.getByText("确认结束", { exact: true }).click();
  await page
    .getByText("确认结束", { exact: true })
    .waitFor({ state: "hidden" });
  const b = await create("feature/b");
  await box.fill("worktree draft");
  await switcher();
  assert(await row("feature/b").getByText("移除工作树").isDisabled());
  await row("Local · main").getByText("新对话").click();
  assert.equal(await box.inputValue(), "main draft");
  await switcher();
  await row("feature/a").getByText("移除工作树").click();
  await act("确认移除");
  await panel.waitFor({ state: "detached" });
  assert(!existsSync(a) && existsSync(b));
  assert.equal(git("rev-parse", "feature/a"), git("rev-parse", "main"));
  await switcher();
  await row("feature/b").getByText("新对话").click();
  assert.equal(await box.inputValue(), "worktree draft");
  console.log(
    "Worktree: two linked checkouts, real PTY init, removal guards, branch retention and draft isolation passed",
  );
});
