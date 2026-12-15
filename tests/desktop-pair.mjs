// Receives a single-use ticket through an anonymous pipe, never argv or URLs.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { chromium } from "playwright";
import { mkdir } from "node:fs/promises";
import { join } from "node:path";
import { develop, verifyReopen } from "./linked-delivery.mjs";

const { origin, code, step } = JSON.parse(readFileSync(0, "utf8"));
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
  if (step) {
    await page.setViewportSize({ width: 1440, height: 920 });
    const cwd = join(process.env.HOME, "delivery");
    const click = (title) => page.getByTitle(title, { exact: true }).click();
    const l = (name) => page.locator(name);
    await click("展开侧栏");
    if (step === "develop") {
      await mkdir(cwd);
      await click("添加项目");
      await page.getByText("手动输入路径", { exact: true }).click();
      await page.getByLabel("本机目录", { exact: true }).fill(cwd);
      await l(".projectForm button.solid").click();
      await page.getByText("确认并添加").click();
      await l(".projectForm").waitFor({ state: "detached" });
      await develop({ page, cwd, l, click });
    } else {
      assert.equal(step, "reopen");
      await verifyReopen({ page, cwd, l, click });
    }
  }
} finally {
  await browser.close();
}
