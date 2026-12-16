import { localBrowser } from "./local-browser.mjs";
import assert from "node:assert/strict";

await localBrowser(async ({ page, l }) => {
  const key = (keys) => page.keyboard.press(keys);
  await page.getByTitle("工作树与环境").waitFor();
  await page.getByLabel("消息", { exact: true }).focus();
  await key("Control+Slash");
  const search = page.getByRole("button", {
    name: "搜索与命令 快捷键",
    exact: true,
  });
  const menu = page.getByRole("listbox", {
    name: "搜索与命令 快捷键",
    exact: true,
  });
  const option = (name) => menu.getByRole("option", { name, exact: true });
  const active = () => page.evaluate(() => document.activeElement?.textContent);
  assert.equal(await page.locator("select").count(), 0);
  const filter = page.getByLabel("搜索快捷键", { exact: true });
  await filter.fill("Ctrl+K");
  assert.equal(await l(".shortcuts .choice-trigger").count(), 1);
  await filter.fill("消息换行");
  assert.equal(await search.count(), 0);
  await l(".shortcuts").getByText("消息换行").waitFor();
  await filter.clear();
  await search.focus();
  await key("ArrowDown");
  await option("Ctrl K").waitFor();
  assert(await option("Ctrl F 对话内查找").isDisabled());
  assert.equal(await active(), "Ctrl K");
  await key("ArrowDown");
  assert.equal(await active(), "Ctrl Shift K");
  await key("Home");
  assert.equal(await active(), "未绑定");
  await key("End");
  assert.equal(await active(), "Ctrl Shift G");
  await key("Escape");
  await menu.waitFor({ state: "hidden" });
  assert.equal(
    await search.evaluate((el) => el === document.activeElement),
    true,
  );
  assert.equal(await search.getAttribute("title"), "Ctrl K");

  await page.setViewportSize({ width: 320, height: 568 });
  await search.click();
  await menu.waitFor();
  const rect = await menu.boundingBox();
  assert(rect.x >= 0 && rect.x + rect.width <= 320);
  assert(rect.y >= 0 && rect.y + rect.height <= 568);
  await key("Tab");
  await menu.waitFor({ state: "hidden" });
  assert.equal(
    await page
      .getByRole("button", { name: "对话内查找 快捷键", exact: true })
      .evaluate((el) => el === document.activeElement),
    true,
  );
  await search.click();
  await option("Ctrl Shift Y").click();
  await key("Escape");
  await page.setViewportSize({ width: 1200, height: 800 });
  await page.reload();
  await page.getByLabel("消息", { exact: true }).focus();
  await key("Control+Slash");
  await search.waitFor();
  assert.equal(await search.getAttribute("title"), "Ctrl Shift Y");
  await key("Escape");
  await key("Control+Shift+y");
  await page.getByRole("dialog", { name: "搜索" }).waitFor();
  await key("Escape");
  await key("Control+Slash");
  await page.getByRole("button", { name: "恢复默认 搜索与命令" }).click();
  assert.equal(await search.getAttribute("title"), "Ctrl K");
  await search.click();
  await option("Ctrl Shift Y").click();
  await page.getByTitle("恢复默认快捷键").click();
  assert.equal(await search.getAttribute("title"), "Ctrl K");
  await key("Escape");
  await key("Control+k");
  await l("dialog[open]").waitFor();
  console.log(
    "Choice menu keyboard, bounds, conflicts, shortcut persistence, and reset verified",
  );
});
