// Receives a single-use ticket through an anonymous pipe, never argv or URLs.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { chromium } from "playwright";

const { origin, code } = JSON.parse(readFileSync(0, "utf8"));
const browser = await chromium.launch({ executablePath: process.env.CHROMIUM });
try {
  const page = await browser.newPage({ viewport: { width: 360, height: 740 } });
  page.setDefaultTimeout(8000);
  await page.goto(origin);
  await page.getByText("没有配对码？").click();
  await page.getByText(/安装与服务管理/).waitFor();
  assert(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth,
    ),
  );
  await page.getByLabel("一次性配对码", { exact: true }).fill(code);
  await page.getByRole("button", { name: "连接", exact: true }).click();
  await page.locator("main").waitFor();
  assert.equal(await page.locator("form input").count(), 0);
  assert.equal(page.url(), origin + "/");
  await page.reload();
  await page.locator("main").waitFor();
  assert.equal(await page.locator("form input").count(), 0);
  console.log("launcher -> paired workspace -> refresh OK");
} finally {
  await browser.close();
}
