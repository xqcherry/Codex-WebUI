import { localBrowser } from "./local-browser.mjs";
import assert from "node:assert/strict";

await localBrowser(async ({ page, l, click }) => {
  const nav = l('aside[data-panel="left"] nav');
  const folder = nav.locator(".folder button[aria-expanded]").first();
  await folder.waitFor();
  const tip = page.getByRole("tooltip");
  assert.equal(await folder.getAttribute("title"), null);
  await folder.hover();
  assert.equal(await tip.innerText(), "~/project");
  await page.mouse.move(0, 0);
  await tip.waitFor({ state: "hidden" });
  await nav.locator(".folder button").nth(1).focus();
  await page.keyboard.press("Shift+Tab");
  await tip.waitFor();
  await page.keyboard.press("Escape");
  await tip.waitFor({ state: "hidden" });
  const draft = page.getByLabel("消息", { exact: true });
  await draft.fill("未提交的工作");
  const initial = await folder.getAttribute("aria-expanded");
  await folder.press("Enter");
  assert.equal(
    await folder.getAttribute("aria-expanded"),
    String(initial !== "true"),
  );
  await folder.press("Space");
  assert.equal(await folder.getAttribute("aria-expanded"), initial);
  assert.equal(await draft.inputValue(), "未提交的工作");
  for (const [api, label] of [
    ["list", "对话列表未能更新"],
    ["projects", "项目列表未能更新"],
    ["thread-pins", "置顶对话未能更新"],
  ]) {
    let calls = 0;
    const endpoint = "**/api/v1/" + api;
    const failOnce = (route) =>
      ++calls === 1 ? route.abort() : route.continue();
    await page.route(endpoint, failOnce);
    const recovered = page.waitForResponse(
      (r) => r.url().endsWith("/" + api) && r.ok(),
    );
    await page.evaluate(() => window.dispatchEvent(new Event("focus")));
    const issue = nav.locator('[data-issue="connection.lost"]');
    await issue.getByRole("status").waitFor();
    assert.equal(await folder.getAttribute("aria-description"), "~/project");
    assert.equal(
      await nav.getByRole("button", { name: "重新加载" }).count(),
      0,
    );
    await recovered;
    await issue.waitFor({ state: "hidden" });
    assert.equal(calls, 2);
    await page.unroute(endpoint, failOnce);
    assert.equal(await draft.inputValue(), "未提交的工作");
  }
  await page.getByRole("button", { name: "已归档", exact: true }).click();
  await nav.getByText("暂无已归档对话").waitFor();
  await page.getByRole("button", { name: "返回最近对话" }).click();
  await click("变更");
  await page.getByText("暂无对话变更").waitFor();
  await page.getByRole("button", { name: "查看工作区 Git 变更" }).click();
  await l(".panel-state").waitFor({ state: "detached" });
  assert.equal(await draft.inputValue(), "未提交的工作");
  console.log(
    "sidebar retained project and draft through list and project errors, archive and changes OK",
  );
});
