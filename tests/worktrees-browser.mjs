import { pickChoice } from "./choice-menu.mjs";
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
  writeFileSync(
    cwd + "/index.html",
    '<button id="count">0</button><script src="app.js"></script>',
  );
  writeFileSync(
    cwd + "/app.js",
    'const b = document.querySelector("#count"); b.onclick = () => b.textContent = Number(b.textContent) + 1;',
  );
  git("add", "notes", "index.html", "app.js");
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
    await act("新建工作树");
    await panel.getByText("高级选项").click();
    await pickChoice(
      page,
      panel.getByRole("button", { name: "基线分支", exact: true }),
      {
        key: "refs/heads/main",
      },
    );
    await panel.getByLabel("新分支名").fill(name);
    if (command)
      await pickChoice(
        page,
        panel.getByRole("button", { name: "从开发环境填入", exact: true }),
        { label: "check-dir" },
      );
    assert.equal(await panel.getByLabel(/^初始化命令/).inputValue(), command);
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
  const settings = async () => {
    await page.getByRole("button", { name: /设置/ }).click();
    await page.getByRole("button", { name: "项目与权限", exact: true }).click();
    await page.getByRole("button", { name: "开发环境", exact: true }).click();
  };
  const button = (name) =>
    l(".defaultsPanel").getByRole("button", { name, exact: true }).click();
  await settings();
  await button("新建环境");
  await page.getByLabel("环境名称").fill("check-dir");
  await page.getByLabel("环境命令").fill("pwd > " + log);
  await button("预览保存");
  await button("确认保存");
  await l(".defaultsPanel article").waitFor();
  assert(!existsSync(log));
  await click("关闭");
  const a = await create("feature/a", "pwd > " + log);
  for (let i = 0; i < 60 && !existsSync(log); i++) await delay(100);
  assert.equal(readFileSync(log, "utf8").trim(), a);
  assert.equal(await box.inputValue(), "");
  await switcher();
  await row("feature/a")
    .getByText(/请先结束/)
    .waitFor();
  await row("feature/a").getByRole("button", { name: "更多操作" }).click();
  assert(await row("feature/a").getByText("移除工作树").isDisabled());
  await click("关闭");
  await click("结束终端");
  await page.getByText("确认结束", { exact: true }).click();
  await page
    .getByText("确认结束", { exact: true })
    .waitFor({ state: "hidden" });
  const b = await create("feature/b");
  assert.equal(
    readFileSync(b + "/app.js", "utf8"),
    readFileSync(cwd + "/app.js", "utf8"),
  );
  await box.fill("worktree draft");
  await switcher();
  await row("feature/b").getByRole("button", { name: "更多操作" }).click();
  assert(await row("feature/b").getByText("移除工作树").isDisabled());
  const search = panel.getByLabel("搜索工作树或分支");
  await search.fill("feature/b");
  assert.equal(await l(".trees article").count(), 1);
  await search.fill("no-match-123");
  await panel.getByText("没有匹配的工作树").waitFor();
  await search.fill("");
  await row("Local · main").getByText("进入").click();
  assert.equal(await box.inputValue(), "main draft");
  await switcher();
  await row("feature/a").getByRole("button", { name: "更多操作" }).click();
  await row("feature/a").getByText("移除工作树").click();
  await act("确认移除");
  await panel.waitFor({ state: "detached" });
  assert(!existsSync(a) && existsSync(b));
  assert.equal(git("rev-parse", "feature/a"), git("rev-parse", "main"));
  await switcher();
  await row("feature/b").getByText("进入").click();
  assert.equal(await box.inputValue(), "worktree draft");
  writeFileSync(b + "/worktree-only.txt", "独立工作树");
  assert(
    !existsSync(cwd + "/worktree-only.txt") &&
      !existsSync(a + "/worktree-only.txt"),
  );
  await settings();
  await button("在当前目录运行");
  await l(".defaultsPanel").getByText(b, { exact: true }).waitFor();
  assert.equal(readFileSync(log, "utf8").trim(), a);
  await button("确认执行");
  await l(".defaultsPanel").waitFor({ state: "detached" });
  for (let i = 0; i < 60 && readFileSync(log, "utf8").trim() !== b; i++)
    await delay(100);
  assert.equal(readFileSync(log, "utf8").trim(), b);
  await settings();
  await button("删除");
  await button("确认删除");
  await l(".defaultsPanel article").waitFor({ state: "detached" });
  await click("关闭");
  await switcher();
  await row("feature/b").getByRole("button", { name: "更多操作" }).click();
  assert(await row("feature/b").getByText("移除工作树").isDisabled());
  const dialog = page.locator("dialog[open]");
  const size = page.viewportSize();
  await page.setViewportSize({ width: 390, height: 844 });
  await page.emulateMedia({ colorScheme: "dark" });
  assert(await dialog.evaluate((el) => el.scrollWidth <= el.clientWidth));
  if (process.env.TREE_SCREENSHOT)
    await dialog.screenshot({ path: process.env.TREE_SCREENSHOT });
  await page.setViewportSize(size);
  await page.emulateMedia({ colorScheme: "light" });
  console.log(
    "Worktree: two linked checkouts, real PTY init, removal guards, branch retention and draft isolation passed",
  );
});
