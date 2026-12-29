import { pickChoice } from "./choice-menu.mjs";
import { localBrowser } from "./local-browser.mjs";
import { readFile, writeFile, symlink } from "node:fs/promises";
import { join } from "node:path";
import assert from "node:assert/strict";
await localBrowser(async ({ page, cwd, click, l }) => {
  const file = join(cwd, "AGENTS.md"),
    global = join(cwd, "../.codex/AGENTS.md");
  const button = (name) =>
    page.getByRole("button", { name, exact: true }).click();
  const open = async () => {
    await page.getByRole("button", { name: /设置/ }).click();
    await page.getByRole("button", { name: "项目与权限", exact: true }).click();
    await page.getByRole("button", { name: /AGENTS.md 指令/ }).click();
  };
  const editor = page.getByLabel("指令正文");
  const panel = l(".defaultsPanel");
  await open();
  await editor.fill("project instructions");
  await click("关闭");
  await open();
  assert.equal(await editor.inputValue(), "project instructions");
  await button("全局");
  await editor.fill("global instructions");
  await button("预览指令修改");
  await button("确认保存");
  await panel.getByText(/已核对磁盘内容/).waitFor();
  assert.equal(await readFile(global, "utf8"), "global instructions");
  await button("当前项目");
  assert.equal(await editor.inputValue(), "project instructions");
  await button("预览指令修改");
  await button("确认保存");
  await panel.getByText(/已核对磁盘内容/).waitFor();
  assert.equal(await readFile(file, "utf8"), "project instructions");
  await editor.fill("new draft");
  await button("预览指令修改");
  await panel.getByText("核对指令修改").waitFor();
  await writeFile(file, "outside change");
  await button("确认保存");
  await panel.getByText(/指令文件已变化/).waitFor();
  assert.equal(await editor.inputValue(), "new draft");
  await button("保留草稿并使用最新基线");
  await button("预览指令修改");
  await button("确认保存");
  await button("恢复上次指令");
  await button("确认恢复");
  await panel.getByText(/已核对磁盘内容/).waitFor();
  assert.equal(await readFile(file, "utf8"), "outside change");
  assert.equal(await readFile(global, "utf8"), "global instructions");
  await symlink(global, join(cwd, "AGENTS.override.md"));
  await pickChoice(
    page,
    page.getByRole("button", { name: "指令文件", exact: true }),
    {
      label: "AGENTS.override.md",
    },
  );
  await panel.getByText(/链接/).waitFor();
  console.log(
    "Chromium AGENTS.md scoped drafts, stale conflict review, restore and override link guard OK",
  );
});
