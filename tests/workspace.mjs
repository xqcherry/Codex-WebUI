// Browser-only release checks: fictitious data, no commands, no model or daily service.
import { chineseUI } from "./chinese-ui.mjs";
import assert from "node:assert/strict";
import { chromium, firefox } from "playwright";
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
async function checkHeader(engine, chinese) {
  const page = await engine.newPage({
    viewport: { width: 1440, height: 900 },
    colorScheme: chinese ? "light" : "dark",
    hasTouch: !chinese,
  });
  page.setDefaultTimeout(5000);
  page.on("pageerror", (e) => errors.push(e.message));
  if (chinese) await chineseUI(page);
  const project = cwd + "-long-project".repeat(6);
  const name = thread.name.repeat(20);
  await page.route("**/api/v1/{list,history,projects}", async (route) => {
    const response = await route.fetch();
    await route.fulfill({
      response,
      json: JSON.parse(await response.text(), (key, value) => {
        if (key === "cwd") return project;
        if (value?.id === thread.id)
          return {
            ...value,
            name,
            planRole: chinese ? "source" : "implementation",
          };
        return value;
      }),
    });
  });
  await page.goto(appUrl);
  await page.locator("form input").fill("fixture");
  await page.keyboard.press("Enter");
  await page.locator(".folder button[aria-expanded=false]").first().click();
  await page.locator("nav .thread").first().click();
  const header = page.locator("main > header");
  await header.locator("strong").filter({ hasText: name }).waitFor();
  await header.locator("strong .plan-role").waitFor();
  const task = header.locator(".task-count, .attention");
  const measure = async (widths) => {
    const issues = await header.evaluate((h, sizes) => {
      const main = h.parentElement;
      const failures = [];
      for (const width of sizes) {
        if (width) main.style.flex = "0 0 " + width + "px";
        const bounds = h.getBoundingClientRect();
        const controls = [
          ...h.querySelectorAll("button, small, strong, .crumb"),
        ].filter((el) => el.offsetWidth);
        const boxes = controls.map((el) => el.getBoundingClientRect());
        for (const [i, r] of boxes.entries()) {
          const el = controls[i];
          const overlap = boxes
            .slice(i + 1)
            .some(
              (other) =>
                r.left < other.right &&
                r.right > other.left &&
                r.top < other.bottom &&
                r.bottom > other.top,
            );
          if (
            overlap ||
            r.left < bounds.left ||
            r.right > bounds.right ||
            r.top < bounds.top ||
            r.bottom > bounds.bottom
          )
            failures.push([
              width,
              el.outerHTML.slice(0, 80),
              "overlap or out of bounds",
            ]);
          if (el.matches(".attention,.task-count")) {
            const range = document.createRange();
            range.selectNodeContents(el);
            const content = range.getBoundingClientRect();
            if (
              !el.querySelector("svg").getBoundingClientRect().width ||
              content.left < r.left ||
              content.right > r.right ||
              content.top < r.top ||
              content.bottom > r.bottom ||
              el.scrollWidth > el.clientWidth + 1
            )
              failures.push({
                width,
                button: [r.left, r.right],
                content: [content.left, content.right],
                next: boxes[i + 1].left,
              });
          }
        }
        if (
          h.scrollWidth > h.clientWidth + 1 ||
          (width && Math.round(bounds.width) !== width)
        )
          failures.push([width, "header width"]);
        const text = h.querySelector("strong > span:last-child");
        if (
          !text.clientWidth ||
          text.scrollWidth <= text.clientWidth ||
          getComputedStyle(text).textOverflow !== "ellipsis"
        )
          failures.push([width, "title"]);
      }
      main.style.flex = "";
      return failures;
    }, widths);
    assert.deepEqual(issues, []);
  };
  const widths = [320, 375, 390, 560, 600, 820, 1024];
  assert.equal(await task.count(), 0);
  await measure(widths);
  if (!chinese)
    await page.addStyleTag({
      content: ".session-header { --nav-size: 19px; font-size: 20px; }",
    });
  for (const [kind, label] of [
    ["runs", chinese ? "执行中" : "Executing"],
    ["inbox", chinese ? "未读" : "Unread"],
    ["requests", chinese ? "待处理" : "Pending"],
  ]) {
    let previous = 0;
    for (const count of [1, 4, 12, 99, 100, 999]) {
      const rows = Array.from({ length: count }, (_, i) => ({
        threadId: "task-" + i,
        turnId: "turn",
        cwd: project,
        items: [],
        status: "completed",
        key: String(i),
        kind: "command",
        params: { threadId: "task-" + i, cwd: project, command: "test" },
      }));
      if (kind === "inbox") emit("inbox", rows);
      else
        for (const row of rows.slice(previous))
          emit(kind === "runs" ? "run" : "request", row);
      previous = count;
      await task.filter({ hasText: count + " " + label }).waitFor();
      await measure(widths);
      if (kind === "runs" && count === 4) {
        await header.locator(".treeToggle").focus();
        await page.keyboard.press("Tab");
        assert(
          await task.evaluate(
            (el) =>
              el.matches(":focus-visible") &&
              getComputedStyle(el).outlineStyle !== "none",
          ),
        );
        await header
          .getByRole("button", { name: count + " " + label, exact: true })
          .click();
        await page.locator(".tasks .task-center-link").click();
        await page.locator(".agent-tasks").waitFor();
        await page.keyboard.press("Escape");
        if (chinese) {
          await header.locator('[data-opener="right"]').click();
          await header.locator(".crumb").waitFor();
          for (const [side, x] of [
            ["left", 350],
            ["right", 930],
          ]) {
            const grip = page.locator('[data-panel="' + side + '"] .grip');
            await grip.hover();
            await page.mouse.down();
            await page.mouse.move(x, 300, { steps: 20 });
            await page.mouse.up();
            await measure([0]);
          }
          assert.equal(await header.locator(".crumb").isVisible(), false);
          assert.equal((await header.boundingBox()).width, 580);
          await page.getByTitle("关闭变更面板").click();
          await page.locator('[data-collapse="left"]').click();
          await measure([0]);
        }
      }
    }
  }
  console.log(
    engine.browserType().name(),
    chinese ? "zh" : "en",
    "session header matrix OK",
  );
  await page.close();
}
try {
  const gecko = await firefox.launch();
  try {
    for (const engine of [browser, gecko]) {
      await checkHeader(engine, true);
      await checkHeader(engine, false);
    }
  } finally {
    await gecko.close();
  }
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
