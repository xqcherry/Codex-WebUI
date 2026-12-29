import { chineseUI } from "./chinese-ui.mjs";
import assert from "node:assert/strict";
import { chromium } from "playwright";
import { app, appUrl, emit, thread, cwd } from "./workspace-fixture.mjs";

const browser = await chromium.launch({ executablePath: process.env.CHROMIUM });
try {
  const page = await browser.newPage();
  page.setDefaultTimeout(3000);
  const resize = (width) => page.setViewportSize({ width, height: 760 });
  const title = (name) => page.getByTitle(name, { exact: true });
  const focused = (el) =>
    el.evaluate((node) => document.activeElement === node);
  const editor = page.getByLabel("消息", { exact: true });
  await resize(1500);
  await chineseUI(page);
  await page.goto(appUrl);
  await page.locator("form input").fill("fixture");
  await page.locator("form button").click();
  const group = page.locator(".folder button[aria-expanded]");
  const activity = group.locator(".project-activity");
  await group.waitFor();
  await page.getByText("Local", { exact: true }).waitFor();
  emit("run", { threadId: "background", turnId: "other", cwd, items: [] });
  await activity.getByText("执行中", { exact: true }).waitFor();
  emit("done", { threadId: "background", cwd, status: "completed" });
  await activity.getByText("未读", { exact: true }).waitFor();
  assert.equal(await group.getAttribute("aria-expanded"), "false");
  await group.click();
  await page.locator("nav .thread").first().click();
  await page.locator("article").waitFor();
  await title("变更").click();
  const left = page.getByRole("separator", { name: "侧栏宽度" });
  const right = page.getByRole("separator", { name: "面板宽度" });
  const saved = page.waitForRequest(
    (r) => r.url().endsWith("/preferences") && r.postDataJSON().right === 450,
  );
  await left.press("ArrowRight");
  assert.equal(await left.getAttribute("aria-valuenow"), "274");
  const rect = await right.boundingBox();
  await page.mouse.move(rect.x + 4, 50);
  await page.mouse.down();
  await page.mouse.move(1050, 50);
  await page.mouse.up();
  assert.equal(await right.getAttribute("aria-valuenow"), "450");
  await editor.fill("继续处理");
  await resize(1050);
  await page.waitForFunction(
    () => innerWidth === 1050 && !document.querySelector("aside.right"),
  );
  assert(await focused(editor));
  await title("变更").click();
  await page.locator(".right.drawer").waitFor();
  await page.keyboard.press("Escape");
  await page.waitForFunction(() => document.activeElement.title === "变更");
  await resize(1500);
  await title("变更").click();
  assert.equal(await right.getAttribute("aria-valuenow"), "450");
  await title("关闭变更面板").click();
  assert(await focused(title("变更")));
  await title("收起侧栏").click();
  assert(await focused(title("展开侧栏")));
  await title("展开侧栏").press("Enter");
  assert(await focused(title("收起侧栏")));
  await title("变更").click();
  await group.click();
  emit("request", {
    kind: "command",
    key: "approval",
    params: { cwd, threadId: thread.id, command: "pnpm test" },
  });
  const approve = page.getByRole("button", { name: "仅允许一次" });
  await approve.waitFor();
  assert.equal(await activity.innerText(), "待处理");
  assert.equal(await group.getAttribute("aria-expanded"), "false");
  await resize(390);
  await approve.click({ trial: true });
  await title("发送").click({ trial: true });
  assert.equal(await editor.inputValue(), "继续处理");
  assert.deepEqual((await saved).postDataJSON(), {
    expected: { left: 264, right: 400 },
    left: 274,
    right: 450,
  });
  console.log("panel resize, focus, approval and send OK");
} finally {
  await browser.close();
  await app.close();
}
