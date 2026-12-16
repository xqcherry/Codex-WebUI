import { localBrowser } from "./local-browser.mjs";
import { mkdir, writeFile, readFile } from "node:fs/promises";
import { join } from "node:path";
import assert from "node:assert/strict";
await localBrowser(async ({ page, cwd, l, click }) => {
  const button = (name) =>
    page.getByRole("button", { name, exact: true }).click();
  await mkdir(join(cwd, "pack"));
  const md =
    "---\nname: check-local\ndescription: Review local files\n---\n# Instructions\nRead only.";
  await writeFile(join(cwd, "pack/SKILL.md"), md);
  await page.getByRole("button", { name: /设置/ }).click();
  await page.getByRole("button", { name: "技能与扩展", exact: true }).click();
  await button("管理本地技能");
  await page.getByText("安装项目技能", { exact: true }).click();
  await page.getByLabel("项目内技能目录").fill("pack");
  await button("预览安装");
  assert.equal(await l(".skillManager pre").innerText(), md);
  const file = join(cwd, "../.codex/skills/check-local/SKILL.md");
  await assert.rejects(readFile(file));
  await button("确认 安装");
  await button("停用");
  await button("确认 停用");
  await l(".skillManager article").filter({ hasText: "已停用" }).waitFor();
  await click("关闭");
  await click("Skills 与 MCP");
  await button("管理本地技能");
  await button("启用");
  await button("确认 启用");
  await l(".skillManager article")
    .filter({ hasText: "check-local" })
    .getByText("停用", { exact: true })
    .waitFor();
  await click("关闭");
  await click("Skills 与 MCP");
  await page.getByText("check-local · 用户技能", { exact: true }).first().waitFor();
  assert.equal(await readFile(file, "utf8"), md);
  console.log(
    "Chromium local Skill installation, disable, reopen, re-enable, composer discovery OK",
  );
});
