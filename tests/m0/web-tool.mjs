// Only the disposable server launched by web-tool.py. No access to daily pairing.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { chromium } from "playwright";
import { chineseUI } from "../chinese-ui.mjs";
const { origin, code, project, markers, tid } = JSON.parse(
  readFileSync(0, "utf8"),
);
assert.match(origin, /^http:\/\/127\.0\.0\.1:\d+$/);
assert(!origin.endsWith(":43101"));
const browser = await chromium.launch({ executablePath: process.env.CHROMIUM });
try {
  const page = await browser.newPage();
  await chineseUI(page);
  const errors = [],
    writes = [];
  page.setDefaultTimeout(15000);
  page.on("pageerror", (e) => errors.push(e.message));
  await page.route("**/*", (route) => {
    const url = new URL(route.request().url());
    if (url.origin !== origin) {
      errors.push("unexpected external request");
      return route.abort();
    }
    if (url.pathname.endsWith("/action") || url.pathname.endsWith("/answer"))
      writes.push(url.pathname);
    return route.continue();
  });
  await page.goto(origin);
  await page.locator("form input").fill(code);
  await page.locator("form button").click();
  await page.getByText("Local", { exact: true }).waitFor();
  if (!tid) {
    await page.getByTitle("添加项目", { exact: true }).click();
    await page.getByText("手动输入路径", { exact: true }).click();
    await page.getByLabel("本机目录", { exact: true }).fill(project);
  } else {
    await page.locator(".folder button[aria-expanded=false]").first().click();
    await page.locator("nav .thread").first().click();
    await page
      .locator(".scroll article")
      .filter({ hasText: markers.at(-2) })
      .waitFor();
    if (markers.length === 2) {
      assert(await page.getByTitle("发送", { exact: true }).isDisabled());
      await page
        .locator("footer button")
        .filter({ hasText: "确认项目" })
        .click();
      assert.equal(
        await page.locator(".projectForm details input").inputValue(),
        project,
      );
    }
  }
  if (markers.length < 3) {
    await page.getByText("选择此文件夹", { exact: true }).click();
    await page.getByText("确认并添加", { exact: true }).click();
    await page.locator(".projectForm").waitFor({ state: "hidden" });
  }
  const input = page.getByLabel("消息", { exact: true });
  await input.fill("Read marker.txt once. Step " + markers.length);
  const [response] = await Promise.all([
    page.waitForResponse((r) => r.url().endsWith("/action")),
    page.getByTitle("发送", { exact: true }).click(),
  ]);
  const out = await response.json();
  assert(response.ok() && out.threadId && !out.failure);
  if (tid) assert.equal(out.threadId, tid);
  await page
    .locator(".scroll article")
    .filter({ hasText: markers.at(-1) })
    .waitFor();
  await page.locator(".execution").waitFor({ state: "hidden" });
  const rows = page
    .locator(".scroll details.activity")
    .filter({ hasText: "cat marker.txt" });
  await rows.nth(markers.length - 1).waitFor();
  assert.equal(await rows.count(), markers.length);
  for (const [index, marker] of markers.entries()) {
    const row = rows.nth(index);
    await row.locator("summary").click();
    await row.getByText(/退出码 0/).waitFor();
    await row.getByText(marker, { exact: true }).waitFor();
  }
  assert.deepEqual(writes, ["/api/v1/action"]);
  assert.deepEqual(errors, []);
  console.log(JSON.stringify(out.threadId));
} finally {
  await browser.close();
}
