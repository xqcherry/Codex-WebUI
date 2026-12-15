import { chineseUI } from "./chinese-ui.mjs";
import { chromium, firefox } from "playwright";
const useFirefox = process.env.TEST_BROWSER === "firefox";
import { execFileSync } from "node:child_process";
import assert from "node:assert/strict";
// Installability requires a non-incognito profile. Playwright removes the temporary profile on close.
const context = useFirefox
  ? await firefox.launchPersistentContext("")
  : await chromium.launchPersistentContext("", {
      executablePath: process.env.CHROMIUM,
    });
try {
  const page = await context.newPage();
  page.setDefaultTimeout(12000);
  const [url, code] = execFileSync(process.execPath, ["apps/bff/open.mts"], {
    encoding: "utf8",
  })
    .trim()
    .split("\n");
  await chineseUI(page);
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
  const folders = page.locator(".folder button[aria-expanded=false]");
  if (process.env.EXPECTED_THREAD || (await folders.count()))
    await folders.first().click();
  if (process.env.EXPECTED_THREAD)
    await page.locator("nav .thread").first().waitFor();
  if (await page.locator("nav .thread").count()) {
    const response = page.waitForResponse((r) => r.url().endsWith("/history"));
    await page.locator("nav .thread").first().click();
    assert.equal((await response).status(), 200);
    await page
      .locator(".scroll .user, .scroll article, .scroll details")
      .first()
      .waitFor();
    if (process.env.EXPECTED_THREAD)
      await page
        .locator(".scroll .user")
        .filter({ hasText: process.env.EXPECTED_THREAD })
        .waitFor();
    console.log("native history rendered");
  }
  assert.equal(await page.locator(".error").count(), 0);
  const other = await page.context().newPage();
  await other.goto(url);
  await other.locator("form input").fill(
    execFileSync(process.execPath, ["apps/bff/open.mts"], {
      encoding: "utf8",
    })
      .trim()
      .split("：")[1],
  );
  await other.locator("form button").click();
  await other.getByText("Local", { exact: true }).waitFor();
  await page.reload();
  await page.getByText("Local", { exact: true }).waitFor();
  await other.getByRole("button", { name: /设置/ }).click();
  await other.getByText("锁定并断开").click();
  await Promise.all(
    [page, other].map((p) =>
      p.locator("form input").waitFor({ timeout: 4000 }),
    ),
  );
  console.log("two tabs recovered, logout cleared both");
  if (!useFirefox) {
    const cdp = await page.context().newCDPSession(page);
    await cdp.send("Page.enable");
    const manifest = await cdp.send("Page.getAppManifest");
    console.log("manifest", manifest.errors.length, manifest.data?.length);
    assert.equal(manifest.errors.length, 0);
    assert.deepEqual(
      (await cdp.send("Page.getInstallabilityErrors")).installabilityErrors,
      [],
    );
  }
} finally {
  await context.close();
}
