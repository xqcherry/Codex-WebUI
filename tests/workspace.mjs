// Browser-only release checks: fictitious data, no commands, no model or daily service.
import { chineseUI } from "./chinese-ui.mjs";
import assert from "node:assert/strict";
import { chromium } from "playwright";
import { mkdtemp, mkdir, writeFile, rm } from "node:fs/promises";
import { join, resolve } from "node:path";
import { tmpdir } from "node:os";
import {
  app,
  appUrl,
  emit,
  writes,
  cwd,
  thread,
} from "./workspace-fixture.mjs";
const root = await mkdtemp(join(tmpdir(), "webui-zoom-"));
const launch = { executablePath: process.env.CHROMIUM };
const browser = await chromium.launch(launch);
const errors = [];
async function check(page, label) {
  page.setDefaultTimeout(5000);
  const cdp = await page.context().newCDPSession(page);
  page.on("pageerror", (e) => errors.push(e.message));
  await page.route("**/*", (route) => {
    if (new URL(route.request().url()).origin === appUrl)
      return route.continue();
    errors.push("unexpected external request");
    return route.abort();
  });
  const title = (name) => page.getByTitle(name, { exact: true });
  const box = page.getByRole("textbox", { name: "消息" });
  const sidebar = async () => {
    if (await title("展开侧栏").isVisible()) await title("展开侧栏").click();
  };
  const capture = async (name) => {
    await page.waitForTimeout(140);
    const { nodes } = await cdp.send("Accessibility.getFullAXTree");
    const unnamed = nodes.filter(
      (n) =>
        !n.ignored &&
        [
          "button",
          "textbox",
          "combobox",
          "dialog",
          "searchbox",
          "menuitem",
        ].includes(n.role?.value) &&
        !n.name?.value?.trim(),
    );
    assert.deepEqual(
      unnamed.map((n) => n.role.value),
      [],
      label + " " + name + " unnamed controls",
    );
    assert(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth + 1,
      ),
      label + " " + name + " overflow",
    );
    if (name === "approval" || name === "running") {
      const clipped = await page.evaluate(() => {
        const controls = document.querySelectorAll(
          "header small, header .attention, header .task-count, .editor [title=停止], .editor [title=追加指导]",
        );
        const compose = document
          .querySelector(".compose")
          .getBoundingClientRect();
        return [...controls]
          .filter((el) => {
            const r = el.getBoundingClientRect();
            return (
              el.scrollWidth > el.clientWidth + 1 ||
              (el.closest(".editor") && r.bottom > compose.bottom + 1)
            );
          })
          .map((el) => el.title || el.textContent);
      });
      assert.deepEqual(
        clipped,
        [],
        label + " " + name + " clipped status or controls",
      );
      assert(
        await page.locator(".execution [role=status]").evaluate((el) => {
          const status = el.getBoundingClientRect();
          const scroll = el.closest(".scroll").getBoundingClientRect();
          return (
            status.height > 0 &&
            status.top >= scroll.top - 1 &&
            status.bottom <= scroll.bottom + 1
          );
        }),
        label + " " + name + " activity hidden outside the chat viewport",
      );
    }
    if (process.env.BASELINE_DIR) {
      // Capture the whole compositor surface: a CSS viewport clip crops at 200%.
      const { data } = await cdp.send("Page.captureScreenshot", {
        format: "png",
        fromSurface: true,
      });
      const png = Buffer.from(data, "base64");
      const width = await page.evaluate(() =>
        Math.round(innerWidth * devicePixelRatio),
      );
      assert(Math.abs(png.readUInt32BE(16) - width) < 2);
      await mkdir(process.env.BASELINE_DIR, { recursive: true });
      await writeFile(
        resolve(process.env.BASELINE_DIR, label + "-" + name + ".png"),
        png,
      );
    }
  };
  await chineseUI(page);
  await page.goto(appUrl);
  await page.locator("form input").fill("fixture");
  await page.keyboard.press("Enter");
  await box.waitFor();
  await capture("empty");
  await sidebar();
  await page.locator(".folder button[aria-expanded=false]").first().click();
  await page.locator("nav .thread").first().click();
  await page.locator("article h3").waitFor();
  assert.equal(await page.locator("article img,article video").count(), 0);
  const link = page.getByRole("link", { name: "阅读说明" });
  assert.equal(await link.getAttribute("target"), "_blank");
  assert.equal(await link.getAttribute("rel"), "noopener noreferrer");
  await capture("history");
  await box.focus();
  await page.keyboard.press("Control+k");
  const dialog = page.getByRole("dialog", { name: "搜索" });
  await dialog.waitFor();
  for (let n = 0; n < 9; n++) {
    await page.keyboard.press("Tab");
    assert(
      await dialog.evaluate((el) => el.contains(document.activeElement)),
      "dialog focus escaped",
    );
  }
  await page.keyboard.press("Escape");
  await dialog.waitFor({ state: "hidden" });
  assert(
    await box.evaluate((el) => el === document.activeElement),
    "focus did not return",
  );
  if (await title("展开侧栏").isVisible()) {
    for (const [opener, side] of [
      ["展开侧栏", "left"],
      ["变更", "right"],
    ]) {
      await title(opener).click();
      const drawer = page.locator("aside.drawer");
      await drawer.waitFor();
      assert.equal(await drawer.getAttribute("data-panel"), side);
      await page.keyboard.press("Shift+Tab");
      assert(
        await drawer.evaluate((el) => el.contains(document.activeElement)),
      );
      await page.keyboard.press("Escape");
      await drawer.waitFor({ state: "hidden" });
      await page.waitForFunction(
        (t) => document.activeElement.title === t,
        opener,
      );
    }
  }
  await box.fill("私有草稿");
  await page.keyboard.press("Shift+Enter");
  assert.equal(await box.inputValue(), "私有草稿\n");
  const files = page.locator('input[type="file"]');
  const file = {
    name: "notes.txt",
    mimeType: "text/plain",
    buffer: Buffer.from("private-note"),
  };
  await files.setInputFiles([file]);
  await title("移除附件").click();
  await files.setInputFiles(Array(9).fill(file));
  const attachmentIssue = page
    .locator('.compose [data-issue="filesystem.attachmentLimit"]')
    .getByRole("alert");
  await attachmentIssue.filter({ hasText: "最多 8" }).waitFor();
  assert.equal(await title("移除附件").count(), 0);
  await title("关闭提示").click();
  await box.evaluate((el) => {
    const clipboardData = new DataTransfer();
    clipboardData.items.add(new File([], "empty.txt"));
    el.dispatchEvent(
      new ClipboardEvent("paste", {
        clipboardData,
        bubbles: true,
        cancelable: true,
      }),
    );
  });
  await attachmentIssue.filter({ hasText: "非空附件" }).waitFor();
  assert.equal(await box.inputValue(), "私有草稿\n");
  await title("关闭提示").click();
  await files.setInputFiles({
    name: "sample.png",
    mimeType: "image/png",
    buffer: Buffer.from(
      "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=",
      "base64",
    ),
  });
  await page.locator(".chips img").evaluate((img) => img.decode());
  await title("移除附件").click();
  await box.fill("");
  const run = {
    threadId: thread.id,
    turnId: "current",
    cwd,
    policy: "on-request",
    sandbox: "readOnly",
    items: [
      {
        type: "agentMessage",
        id: "a",
        text: "正在核对主题切换前后的段落位置。",
      },
    ],
    diff: "diff --git a/reader.ts b/reader.ts\n--- a/reader.ts\n+++ b/reader.ts\n@@ -1 +1 @@\n-const offset = 0;\n+const offset = savedPosition;",
  };
  emit("run", run);
  await page.locator(".execution").waitFor();
  await capture("running");
  emit("request", {
    kind: "command",
    key: "approval",
    params: {
      cwd,
      threadId: thread.id,
      command: "pnpm test " + "--filter demo ".repeat(60),
      reason: "验证阅读位置恢复",
    },
  });
  const approve = page.getByRole("button", { name: "仅允许一次" });
  await approve.waitFor();
  await capture("approval");
  async function visibleActions(buttons) {
    for (const item of buttons) {
      assert(
        await item.evaluate((el) => {
          const r = el.getBoundingClientRect();
          return (
            r.top >= 0 &&
            r.bottom <= innerHeight + 1 &&
            r.left >= 0 &&
            r.right <= innerWidth + 1 &&
            el.contains(
              document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2),
            )
          );
        }),
        label + " approval clipped",
      );
    }
    for (const item of buttons) await item.focus();
  }
  await visibleActions([approve, page.getByRole("button", { name: "拒绝" })]);
  emit("resolved", "approval");
  await approve.waitFor({ state: "hidden" });
  emit("request", {
    kind: "input",
    key: "questions",
    params: {
      cwd,
      threadId: thread.id,
      questions: Array.from({ length: 5 }, (_, i) => ({
        id: String(i),
        header: "步骤 " + i,
        question: "说明 " + i,
      })),
    },
  });
  const submit = page.locator(".approval .solid");
  await submit.waitFor();
  assert(await submit.isDisabled());
  for (let i = 0; i < 5; i++)
    await page.getByLabel("说明 " + i, { exact: true }).fill("示例");
  assert(await submit.isEnabled());
  await visibleActions([
    submit,
    page.locator(".approval footer button").first(),
  ]);
  emit("resolved", "questions");
  await submit.waitFor({ state: "hidden" });
  await title("变更").click();
  await page.locator(".patch .plus").waitFor();
  await capture("diff");
  await title("关闭变更面板").click();
  emit("done", { threadId: thread.id, cwd, status: "completed" });
  await sidebar();
  await page.getByRole("button", { name: /设置/ }).click();
  await page.getByRole("dialog", { name: "设置" }).waitFor();
  await capture("settings");
  await page.keyboard.press("Escape");
  await page.locator("dialog").waitFor({ state: "hidden" });
  const stored = await page.evaluate(() =>
    JSON.stringify([localStorage, sessionStorage]),
  );
  for (const value of ["私有草稿", "private-note", "阅读偏好", cwd])
    assert(!stored.includes(value));
  console.log(
    label,
    "6 states, accessible names, keyboard, attachment limits, Markdown, storage OK",
  );
}
let zoom;
try {
  for (const [width, height, colorScheme] of [
    [1440, 900, "light"],
    [1280, 720, "dark"],
    [768, 1024, "light"],
    [390, 844, "dark"],
    [320, 568, "light"],
    [568, 320, "light"],
  ]) {
    const page = await browser.newPage({
      viewport: { width, height },
      colorScheme,
    });
    await check(page, width + "-" + colorScheme);
    await page.close();
  }
  await mkdir(join(root, "Default"));
  await writeFile(
    join(root, "Default/Preferences"),
    JSON.stringify({
      partition: { default_zoom_level: { x: Math.log(2) / Math.log(1.2) } },
    }),
  );
  zoom = await chromium.launchPersistentContext(root, {
    ...launch,
    viewport: null,
    args: ["--window-size=1440,900"],
  });
  const page = await zoom.newPage();
  await chineseUI(page);
  await page.goto(appUrl);
  assert.equal(await page.evaluate(() => devicePixelRatio), 2);
  assert.equal(await page.evaluate(() => innerWidth), 720);
  await check(page, "zoom-200");
  assert.deepEqual(errors, []);
  assert.deepEqual(writes, []);
} finally {
  await zoom?.close();
  await browser.close();
  await app.close();
  await rm(root, { recursive: true, force: true });
}
