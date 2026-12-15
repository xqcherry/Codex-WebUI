import { localBrowser } from "./local-browser.mjs";
import assert from "node:assert/strict";
await localBrowser(async ({ page, l }) => {
  const key = (keys) => page.keyboard.press(keys);
  await page.getByTitle("工作树与环境").waitFor();
  await page.getByLabel("消息", { exact: true }).focus();
  await key("Control+Slash");
  const search = page.getByLabel("搜索与命令快捷键");
  assert(await search.locator("option[value=f]").isDisabled());
  await search.selectOption("shift+y");
  await key("Escape");
  await page.reload();
  await page.getByText("Ctrl Shift Y", { exact: true }).waitFor();
  await key("Control+Shift+y");
  await page.getByRole("dialog", { name: "搜索" }).waitFor();
  await key("Escape");
  await key("Control+Slash");
  await page.getByText("恢复默认快捷键").click();
  assert.equal(await search.inputValue(), "k");
  await key("Escape");
  await key("Control+k");
  await l("dialog[open]").waitFor();
  console.log(
    "Shortcut assignment, conflicts, reload persistence and reset OK",
  );
});
