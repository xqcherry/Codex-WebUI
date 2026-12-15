import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { localBrowser } from "./local-browser.mjs";

await localBrowser(async ({ page, home }) => {
  const env = { PATH: process.env.PATH, CODEX_HOME: home, HOME: home };
  await page.evaluate(() => sessionStorage.clear());
  await page.context().clearCookies();
  await page.reload();
  const field = page.getByLabel("访问密钥");
  const [url, line] = execFileSync(process.execPath, ["apps/bff/open.mts"], {
    env,
    encoding: "utf8",
  })
    .trim()
    .split("\n");
  assert.equal(url, new URL(page.url()).origin);
  await field.fill(line.split("：")[1]);
  let calls = 0;
  let release;
  const gate = new Promise((resolve) => {
    release = resolve;
  });
  await page.route("**/api/v1/session", async (route) => {
    calls++;
    await gate;
    await route.continue();
  });
  await page.route("**/api/v1/status", (route) => route.abort(), { times: 1 });
  const pending = page.waitForRequest("**/api/v1/session");
  await page.locator("form").evaluate((form) => {
    form.requestSubmit();
    form.requestSubmit();
  });
  await pending;
  await page.waitForTimeout(120);
  console.log("session requests=" + calls);
  release();
  assert.equal(calls, 1);
  await page.getByRole("button", { name: "重新连接", exact: true }).click();
  await page.locator("main").waitFor();
  assert.equal(calls, 1);
  assert.equal(await field.count(), 0);
  await page.unroute("**/api/v1/session");
  await page.reload();
  await page.locator("main").waitFor();
  console.log("status retry and refresh OK");
});
