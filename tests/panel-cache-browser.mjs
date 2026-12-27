import assert from "node:assert/strict";
import { localBrowser } from "./local-browser.mjs";
await localBrowser(async ({ page }) => {
  await page.waitForTimeout(1300);
  let count = 0;
  await page.route("**/api/v1/agent-tasks", async (r) => {
    count++;
    await new Promise((f) => setTimeout(f, 300));
    await r.continue();
  });
  for (let i = 0; i < 2; i++) {
    const b = page.getByRole("button", { name: "任务中心", exact: true });
    const timing = await b.evaluate(async (b) => {
      const start = performance.now();
      b.click();
      const wait = async (f) => {
        while (!f() && performance.now() - start < 2500)
          await new Promise(requestAnimationFrame);
        return Math.round(performance.now() - start);
      };
      const dialog = () => document.querySelector("dialog[open]");
      const frame = await wait(dialog),
        h = dialog().offsetHeight,
        content = await wait(() => dialog().innerText.includes("暂无任务"));
      return { frame, content, shift: dialog().offsetHeight - h };
    });
    console.log(timing, count);
    assert.ok(timing.content < 2500);
    assert.equal(count, 1);
    await page.keyboard.press("Escape");
  }
  // Expire the entry and reopen while revalidation is still in flight.
  await page.evaluate(() => {
    const now = Date.now;
    Date.now = () => now() + 6000;
  });
  const opener = page.getByRole("button", { name: "任务中心", exact: true });
  const response = page.waitForResponse((r) =>
    r.url().endsWith("/agent-tasks"),
  );
  for (let i = 0; i < 3; i++) {
    await opener.evaluate((b) => b.click());
    await page.getByText("暂无任务", { exact: true }).waitFor();
    await page.keyboard.press("Escape");
  }
  await response;
  assert.equal(count, 2);
});
