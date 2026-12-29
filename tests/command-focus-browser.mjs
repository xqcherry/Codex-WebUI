import assert from "node:assert/strict";
import { localBrowser } from "./local-browser.mjs";

await localBrowser(async ({ page, l, cwd }) => {
  const box = page.getByLabel("消息", { exact: true });
  const dialog = l("dialog[open]");
  await page.getByTitle("工作树与环境").waitFor();
  for (const name of [
    "pwd",
    "cwd",
    "status",
    "usage",
    "help",
    "warnings",
    "project",
  ]) {
    await box.fill("/" + name);
    await box.press("Enter");
    await dialog.waitFor();
    const focused = await dialog.evaluate(
      (el) => el.querySelector(":focus")?.tagName,
    );
    assert(["B", "INPUT", "TEXTAREA"].includes(focused), name + ": " + focused);
    if (name === "project") assert.equal(focused, "INPUT");
    if (name === "pwd" || name === "cwd")
      assert.equal(
        await dialog.locator(".current-directory code").textContent(),
        cwd,
      );
    if (name === "usage")
      await dialog
        .locator(".quota")
        .getByText(/额度暂不可用|当前账号未提供额度窗口|剩余/)
        .first()
        .waitFor();
    if (name === "warnings") await dialog.getByText("暂无警告").waitFor();
    await page.keyboard.press("Tab");
    assert(await dialog.evaluate((el) => el.contains(document.activeElement)));
    await page.keyboard.press("Escape");
    await dialog.waitFor({ state: "hidden" });
    assert(await box.evaluate((el) => el === document.activeElement), name);
  }
  // Exercise failed fetch separately from the real empty list.
  await page.route("**/api/v1/warnings", (route) => route.abort(), {
    times: 1,
  });
  await box.fill("/warnings");
  await box.press("Enter");
  await dialog
    .locator('.warningPanel [data-issue="connection.lost"] [role=status]')
    .waitFor();
  assert.equal(await dialog.getByText("暂无警告").count(), 0);
  assert.equal(
    await dialog.getByRole("button", { name: "刷新警告" }).count(),
    0,
  );
  await dialog.getByText("暂无警告").waitFor();
  console.log("Command focus, Tab, Escape and return to composer OK");
});
