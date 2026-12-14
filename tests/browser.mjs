import { chromium } from "playwright";
import { execFileSync } from "node:child_process";
import assert from "node:assert/strict";
const browser = await chromium.launch({ executablePath: process.env.CHROMIUM });
try {
  const page = await browser.newPage();
  page.setDefaultTimeout(12000);
  const [url, code] = execFileSync(process.execPath, ["apps/bff/open.mts"], {
    encoding: "utf8",
  })
    .trim()
    .split("\n");
  await page.goto(url);
  const check = () =>
    page.evaluate(
      async () =>
        (
          await fetch("/api/v1/list", {
            method: "POST",
            headers: { "content-type": "application/json", "x-webui": "1" },
            body: "{}",
          })
        ).status,
    );
  assert.equal(await check(), 401);
  await page.locator("form input").fill(code.split("：")[1]);
  await page.locator("form button").click();
  await page.getByText("Local", { exact: true }).waitFor();
  assert.equal(await check(), 401);
  console.log("paired, SSE connected, cookie-only requests denied");
  await page.reload();
  await page.getByText("Local", { exact: true }).waitFor();
  console.log("session recovered");
  await page.waitForTimeout(1500);
  if (await page.locator("nav .thread").count()) {
    const response = page.waitForResponse((r) => r.url().endsWith("/history"));
    await page.locator("nav .thread").first().click();
    assert.equal((await response).status(), 200);
    await page
      .locator(".scroll .user, .scroll article, .scroll details")
      .first()
      .waitFor();
    console.log("native history rendered");
  }
  console.log("errors visible:", await page.locator(".error").count());
} finally {
  await browser.close();
}
