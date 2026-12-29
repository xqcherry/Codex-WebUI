// Self-contained Chromium touch / layout tests. No external server, real paths or model.
import { chineseUI } from "./chinese-ui.mjs";
import { chromium } from "playwright";
import assert from "node:assert/strict";
import { resolve } from "node:path";
import Fastify from "fastify";
import assets from "@fastify/static";

const app = Fastify();
app.register(assets, {
  root: resolve(process.env.TEST_APP_ROOT || ".", "apps/web/dist"),
});
const thread = {
  id: "fixture",
  name: "移动端项目检查",
  preview: "demo",
  cwd: "/demo",
  updatedAt: "2026-01-01",
};
const content =
  "export const name = 'Demo';\nexport const value = " +
  JSON.stringify("移动端换行".repeat(24)) +
  ";\n";
const path = "src/mobile view.ts";
const history = {
  thread,
  usage: {
    last: { inputTokens: 888, outputTokens: 112, totalTokens: 1000 },
    total: { totalTokens: 3033 },
    modelContextWindow: 4000,
  },
  turns: [
    {
      id: "turn",
      status: "completed",
      items: [
        {
          id: "text",
          type: "agentMessage",
          text:
            "### 检查结果\n\n文件预览和差异对比已就绪。\n\n|项目|结果|\n|---|---|\n|布局|正常|\n\n```ts\n" +
            content +
            "```",
        },
      ],
    },
  ],
  nextCursor: null,
};
const patch = [
  "diff --git a/app.ts b/app.ts",
  "--- a/app.ts",
  "+++ b/app.ts",
  "@@ -1,2 +1,2 @@",
  "-const name = 'web';",
  "+const name = 'mobile';",
  " shared",
  "@@ -20 +20,2 @@",
  "-let value=0;",
  "+let value=1;",
  "+export const label = " + JSON.stringify("mobile".repeat(32)) + ";",
  "\\ No newline at end of file",
].join("\n");
const responses = {
  session: { page: "fixture", factor: "test" },
  status: { profile: { username: "demo" }, version: "0.177.4" },
  "title-branch": {branch: "feature/" + "long-branch-".repeat(8)},
  preferences: { theme: "system", left: 264, right: 400 },
  account: { type: "local" },
  "thread-pins": { items: [] },
  list: { items: [thread] },
  history,
  projects: [{ cwd: thread.cwd, available: true }],
  models: [
    {
      model: "demo",
      label: "文本模型",
      default: true,
      images: false,
      efforts: ["low"],
    },
    {
      model: "multi",
      label: "多模态模型",
      images: true,
      efforts: ["medium", "high"],
    },
  ],
  integrations: {
    servers: [
      { name: "demo", status: "ready" },
      { name: "test", status: "disabled" },
    ],
    skills: [
      { id: "docs", name: "文档", scope: "项目", description: "阅读项目说明" },
    ],
  },
};
const writes = [],
  requests = [],
  previews = [],
  errors = [];
let stream;
app.post("/api/v1/files/preview", async (req) => {
  previews.push(req.body);
  if (req.body.path === "src/logo.png") return { binary: true };
  return { text: content };
});
app.post("/api/v1/:name", async (req, res) => {
  const key = req.params.name;
  if (key === "events") {
    res.hijack();
    stream = res.raw;
    stream.writeHead(200, { "Content-Type": "text/event-stream" });
    stream.write(
      "data: " +
        JSON.stringify({
          type: "sync",
          seq: 0,
          generation: "s",
          payload: {
            token: "s",
            state: {
              online: true,
              generation: 1,
              version: "0.177.4",
              windowTitle: true,
              chatContext: true,
            },
            runs: [],
            requests: [],
          },
        }) +
        "\n\n",
    );
    return;
  }
  if (["action", "project", "answer"].includes(key)) writes.push(key);
  if (key === "files") {
    requests.push(req.body);
    if (req.body.mode === "list")
      return {
        entries: req.body.path
          ? [
              { name: "mobile view.ts", dir: false },
              { name: "logo.png", dir: false },
            ]
          : [
              { name: "src", dir: true },
              { name: "README.md", dir: false },
            ],
      };
    return res.code(400).send({ error: "Expected a directory list" });
  }
  if (key === "git") {
    if (req.body.diff) return { text: patch };
    return {
      changes: [
        { path: "app.ts", group: "work", status: "M" },
        { path: "index.ts", group: "index", status: "M" },
      ],
    };
  }
  return responses[key] ?? {};
});
const browser = await chromium.launch({ executablePath: process.env.CHROMIUM });
try {
  const url = await app.listen({ host: "127.0.0.1", port: 0 });
  const context = await browser.newContext({
    viewport: { width: 390, height: 844 },
    isMobile: true,
    hasTouch: true,
    deviceScaleFactor: 1,
    permissions: ["notifications"],
  });
  const page = await context.newPage();
  page.setDefaultTimeout(6000);
  page.on("pageerror", (e) => {
    errors.push(e.message);
    console.error(e.message);
  });
  async function capture(name) {
    if (!process.env.BASELINE_DIR) return;
    await page.waitForTimeout(200);
    await page.screenshot({
      path: resolve(process.env.BASELINE_DIR, name + ".png"),
    });
  }
  const title = (t) => page.getByTitle(t, { exact: true });
  const text = (t) => page.getByText(t, { exact: true });
  const box = page.getByLabel("消息", { exact: true });
  const nav = page.locator("aside.right");
  async function bounds() {
    await page.waitForTimeout(150);
    const result = await page.evaluate(() => {
      const view = visualViewport;
      const el = document.querySelector("textarea").getBoundingClientRect();
      const send = document
        .querySelector(".editor .round")
        .getBoundingClientRect();
      const footer = document.querySelector(".editor footer");
      return {
        top: el.top,
        bottom: Math.max(el.bottom, send.bottom),
        limit: view.height + view.offsetTop,
        overflow: Math.max(
          document.body.scrollWidth - innerWidth,
          footer.scrollWidth - footer.clientWidth,
        ),
      };
    });
    assert.ok(
      result.top >= 0 &&
        result.bottom <= result.limit + 1 &&
        result.overflow <= 1,
      JSON.stringify(result),
    );
  }
  await chineseUI(page);
  await page.goto(url);
  await page.locator("form input").fill("pair");
  await page.locator("form button").tap();
  async function checkPhoneNavigation(height) {
    for (const width of [320, 360, 390, 430]) {
      await page.setViewportSize({ width, height });
      const before = await box.boundingBox();
      await title("展开侧栏").tap();
      const panel = page.locator('aside[data-panel="left"]');
      const edges = await panel.evaluate((el) => {
        const rect = el.getBoundingClientRect();
        const right = document.elementFromPoint(innerWidth - 1, innerHeight / 2);
        const iconLeft = [...el.querySelectorAll(':scope > button > svg, .quick-compose button:first-child svg')]
          .map(icon => icon.getBoundingClientRect().left);
        return { left: rect.left, right: rect.right, width: innerWidth,
          covered: el.contains(right), aligned: Math.max(...iconLeft) - Math.min(...iconLeft) };
      });
      assert.ok(edges.left === 0 && edges.right === width && edges.covered && edges.aligned <= 1, JSON.stringify(edges));
      await title("收起侧栏").tap();
      assert.deepEqual(await box.boundingBox(), before);
    }
    await page.setViewportSize({ width: 390, height: 844 });
  }
  await checkPhoneNavigation(740);
  await title("展开侧栏").tap();
  await page.locator(".folder button[aria-expanded=false]").first().tap();
  await page.locator(".thread").first().tap();
  await page.locator(".source").waitFor();
  await checkPhoneNavigation(844);
  const meter = page.getByRole("button", { name: "查看上下文用量" });
  const popup = page.locator(".usage-popover");
  const geometry = () => page.locator(".project-context > button, .editor")
    .evaluateAll(nodes => nodes.map(node => node.getBoundingClientRect().toJSON()));
  await title("查看工作区 Git 变更").waitFor();
  for (const width of [320, 390]) {
    await page.setViewportSize({width, height:844});
    const before = await geometry();
    assert.equal(before.length, 4);
    assert.equal(await meter.innerText(), "25%");
    await meter.tap();
    await popup.getByText("888", {exact:true}).waitFor();
    assert.deepEqual(await geometry(), before);
    const rect = await popup.boundingBox();
    assert.ok(rect.x >= 0 && rect.x + rect.width <= width);
    assert.ok(rect.y >= 0 && rect.y + rect.height < before[2].y);
    await meter.tap();
    await popup.waitFor({state:"hidden"});
    assert.deepEqual(await geometry(), before);
  }
  await title("代码自动换行").tap();
  assert.equal(await page.locator(".source .numbered .code-line").count(), 2);
  assert(
    await page
      .locator(".source pre")
      .evaluate((e) => e.scrollWidth <= e.clientWidth + 1),
  );
  await title("行号").tap();
  assert.equal(await page.locator(".numbered").count(), 0);
  await title("行号").tap();
  await capture("touch-code");
  await box.fill("检查 @sr");
  const options = page.locator("#references");
  await options.getByText("src", { exact: true }).waitFor();
  await box.press("Tab");
  await options.getByText("mobile view.ts").tap();
  assert.equal(await box.inputValue(), '检查 @"src/mobile view.ts" ');
  await box.fill("检查 @src");
  await options.getByText("src", { exact: true }).tap();
  assert.equal(await box.inputValue(), "检查 @src/ ");
  await box.fill("检查 $文");
  await options.getByText("文档").waitFor();
  await box.press("Enter");
  await page.locator(".chips button").filter({ hasText: "文档" }).tap();
  assert.equal(await box.inputValue(), "检查 ");
  await box.fill("检查");
  await title("变更").tap();
  await nav.getByText("文件", { exact: true }).tap();
  await title("src").tap();
  await nav.locator(".file-tree").getByTitle(path, { exact: true }).tap();
  await nav.locator(".source").waitFor();
  await capture("touch-file");
  await text("返回文件树").tap();
  assert.equal(await title("src").getAttribute("aria-expanded"), "true");
  await title("src/logo.png").tap();
  await text("下载文件").waitFor();
  await text("返回文件树").tap();
  await nav.locator(".file-tree").getByTitle(path, { exact: true }).tap();
  await text("引用路径").tap();
  await nav.waitFor({ state: "hidden" });
  assert.equal(await box.inputValue(), '检查 @"src/mobile view.ts" ');
  assert(requests.length > 0);
  assert(requests.every((r) => r.cwd === thread.cwd && r.mode === "list"));
  assert.deepEqual(
    new Set(previews.map((r) => r.path)),
    new Set([path, "src/logo.png"]),
  );
  for (const r of previews)
    assert.deepEqual(r, { cwd: thread.cwd, path: r.path });
  await title("变更").tap();
  await nav.getByText("Git", { exact: true }).tap();
  await page.getByLabel("筛选变更文件").fill("app");
  await title("app.ts").tap();
  assert.equal(await title("index.ts").count(), 0);
  await title("差异自动换行").tap();
  await title("下一个差异块").tap();
  await text("1/2").waitFor();
  await title("下一个差异块").tap();
  await text("2/2").waitFor();
  assert.equal(await nav.locator(".plus").count(), 3);
  assert.equal(await nav.locator(".minus").count(), 2);
  assert(
    await nav
      .locator(".patch")
      .evaluate((e) => e.scrollWidth <= e.clientWidth + 1),
  );
  await capture("touch-diff");
  await text("引用路径").tap();
  assert.match(await box.inputValue(), /@app\.ts /);
  await page.keyboard.press("Control+Shift+m");
  await page.locator(".model-name").tap();
  await page.getByLabel("搜索模型").fill("multi");
  await page.locator(".models").getByText("多模态模型", { exact: true }).tap();
  const slider = page.getByRole("slider", { name: "推理强度" });
  const track = await slider.boundingBox();
  await slider.tap({ position: { x: track.width - 10, y: track.height / 2 } });
  await page.keyboard.press("Escape");
  const model = page.locator(".model-control");
  assert.equal(await model.locator("span").innerText(), "多模态模型");
  assert.equal(await model.locator("small").innerText(), "高");
  await model.tap();
  await page.locator(".model-name").tap();
  await page.locator(".models").getByText("文本模型", { exact: true }).tap();
  assert.equal(await slider.count(), 0);
  await page.getByRole("button", { name: "推理强度 · 轻度" }).tap();
  await page.keyboard.press("Escape");
  assert.equal(await model.locator("small").innerText(), "轻度");
  await title("Skills 与 MCP").tap();
  await text("已就绪").waitFor();
  await page.getByLabel("搜索技能与服务").fill("说明");
  await page.locator(".skill").tap();
  await page.locator(".chips button").first().waitFor();
  await page.locator(".chips button").first().tap();
  console.log(
    "touch file tree, relative path insertion, diff hunks, code wrapping, usage, models and skills OK",
  );
  await box.tap();
  // Emulate iOS-style visual viewport changes while keeping layout dimensions.
  await page.evaluate(() => {
    Object.defineProperty(visualViewport, "height", {
      value: 385,
      configurable: true,
    });
    visualViewport.dispatchEvent(new Event("resize"));
  });
  await bounds();
  await capture("keyboard");
  // A preference change in another tab must leave the active touch draft
  // and send button in view, even with a software keyboard open.
  const draft = await box.inputValue();
  const mode = page.getByRole("button", { name: "表达模式", exact: true });
  let seq = 0;
  function chatMode(enabled) {
    const preferences = {
      enabled,
      lastMode: "chat",
      verbosity: "adaptive",
      visuals: true,
      locked: false,
    };
    const frame = {
      type: "chatPreferences",
      seq: ++seq,
      generation: "s",
      payload: { preferences },
    };
    stream.write("data: " + JSON.stringify(frame) + "\n\n");
  }
  assert.equal(await mode.count(), 0);
  chatMode(true);
  await mode.waitFor();
  for (const width of [320, 390]) {
    await page.setViewportSize({ width, height: 844 });
    await bounds();
    assert.equal(await box.inputValue(), draft);
  }
  chatMode(false);
  await mode.waitFor({ state: "detached" });
  assert.equal(await box.inputValue(), draft);
  await page.evaluate(() => {
    delete visualViewport.height;
    visualViewport.dispatchEvent(new Event("resize"));
  });
  for (const [width, height] of [
    [768, 1024],
    [1024, 768],
    [844, 390],
    [568, 320],
    [320, 568],
    [390, 844],
  ]) {
    await page.setViewportSize({ width, height });
    await bounds();
    if (width === 768 || width === 1024) {
      await page.emulateMedia({
        colorScheme: width === 768 ? "light" : "dark",
      });
      await capture("tablet-" + width);
    }
  }
  await box.fill("");
  await title("展开侧栏").tap();
  await page.getByRole("button", { name: /设置/ }).tap();
  await page.getByRole("button", { name: "通知与桌面", exact: true }).tap();
  await text("开启系统通知").tap();
  await text("关闭系统通知").waitFor();
  await page.waitForFunction(
    async () =>
      !!(await navigator.serviceWorker.getRegistration("/notifications/"))
        ?.active,
  );
  assert.equal(
    await page.evaluate(() => !!navigator.serviceWorker.controller),
    false,
  );
  assert.deepEqual(await page.evaluate(() => caches.keys()), []);
  await text("关闭系统通知").tap();
  await page.locator("dialog button[title=关闭]").tap();
  assert.equal(writes.length, 0);
  assert.deepEqual(errors, []);
  console.log(
    "simulated keyboard, rotation, 320px viewport, notification-only worker and no writes OK",
  );
} finally {
  await browser.close();
  await app.close();
}
