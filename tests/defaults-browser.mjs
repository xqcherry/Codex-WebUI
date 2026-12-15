import { pickChoice } from "./choice-menu.mjs";
import { localBrowser } from "./local-browser.mjs";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { join } from "node:path";
import { readFile, writeFile, appendFile } from "node:fs/promises";
await localBrowser(async ({ page, cwd, l }) => {
  execFileSync("git", ["init", "-q", cwd], {
    env: { PATH: process.env.PATH, HOME: join(cwd, "..") },
  });
  const path = join(cwd, "../.codex/config.toml");
  const raw =
    'approval_policy="on-request"\nsandbox_mode="workspace-write"\n[projects."' +
    cwd +
    '"]\ntrust_level="trusted"\n[extra]\nunknown=123\n';
  await writeFile(path, raw, { mode: 0o600 });
  const button = (name) =>
    page.getByRole("button", { name, exact: true }).click();
  const field = (name) =>
    page.getByRole("button", { name: "默认" + name, exact: true });
  const panel = l(".defaultsPanel");
  const open = async () => {
    await page.getByRole("button", { name: /设置/ }).first().click();
    await button("默认模型与权限");
    await panel.locator("code").waitFor();
  };
  await open();
  await field("模型").click();
  const firstModel = page
    .getByRole("listbox", { name: "默认模型", exact: true })
    .getByRole("option")
    .nth(1);
  const model = await firstModel.getAttribute("data-choice-value");
  assert(model);
  await firstModel.click();
  await pickChoice(page, field("推理强度"), { key: "low" });
  await button("预览更改");
  await panel.getByText("确认默认设置").waitFor();
  assert.equal(await readFile(path, "utf8"), raw);
  await button("确认保存");
  await panel.getByText(/已保存并核对/).waitFor();
  assert((await readFile(path, "utf8")).includes(model));
  await page.keyboard.press("Escape");
  await open();
  await panel.getByText("生效：" + model, { exact: true }).waitFor();
  await button("当前项目");
  await panel
    .getByText(join(cwd, ".codex/config.toml"), { exact: true })
    .waitFor();
  await pickChoice(page, field("沙箱"), { key: "read-only" });
  await pickChoice(page, field("审批策略"), { key: "deny-requests" });
  await button("预览更改");
  await button("确认保存");
  await panel.getByText("生效：只读").waitFor();
  await button("全局");
  await button("恢复上次模型设置");
  await button("确认恢复");
  await panel.getByText(/已恢复模型/).waitFor();
  assert.equal(await readFile(path, "utf8"), raw);
  await pickChoice(page, field("沙箱"), { key: "read-only" });
  await button("预览更改");
  await panel.getByText("确认默认设置").waitFor();
  await appendFile(path, "# external edit\n");
  await button("确认保存");
  await panel.getByText(/已变化/).waitFor();
  assert.equal(await readFile(path, "utf8"), raw + "# external edit\n");
  console.log(
    "Chromium scoped defaults: save, reopen, project restrictions, restore, stale rejection OK",
  );
});
