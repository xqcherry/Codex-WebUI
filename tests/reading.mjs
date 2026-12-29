// Synthetic browser fixture: no native history, credentials or model calls.
import { chineseUI } from "./chinese-ui.mjs";
import { readFile } from "node:fs/promises";
import Fastify from "fastify";
import assets from "@fastify/static";
import { resolve } from "node:path";
import { chromium, firefox } from "playwright";
const useFirefox = process.env.TEST_BROWSER === "firefox";
import assert from "node:assert/strict";
const app = Fastify();
app.register(assets, {
  root: resolve(process.env.TEST_APP_ROOT || ".", "apps/web/dist"),
});
const cwd = "/demo";
const threads = ["阅读体验", "代码示例"].map((name, i) => ({
  id: String(i + 1),
  name,
  cwd,
  updatedAt: i === 0 ? "2020-01-01" : new Date().toISOString(),
}));
const api = {
  session: { page: "test", factor: "test" },
  status: { profile: { username: "demo" }, goals: true },
  goal: { goal: null },
  preferences: { theme: "system", left: 264, right: 400 },
  projects: [{ cwd, available: true }],
  models: [],
  account: {},
  "thread-pins": { items: [] },
  list: { items: threads },
};
let completedCode;
let repeat = false;
let events;
const reconnects = [];
let seq = 2;
const emit = (type, payload) =>
  events.write(
    "data: " +
      JSON.stringify({ seq: ++seq, generation: "1", type, payload }) +
      "\n\n",
  );
let writes = 0;
app.post("/api/v1/:name", async (req, res) => {
  const name = req.params.name;
  if (name === "events") {
    reconnects.push(req.body.last);
    events = res.raw;
    res.hijack();
    res.raw.writeHead(200, { "Content-Type": "text/event-stream" });
    res.raw.write(
      "data: " +
        JSON.stringify({
          seq: 0,
          generation: "1",
          type: "sync",
          payload: {
            token: "test",
            state: { online: true, generation: 1, goals: true },
            runs: [],
            requests: [],
          },
        }) +
        "\n\n",
    );
    return;
  }
  if (name === "favorite") {
    emit("favorites", req.body.star ? [req.body.threadId] : []);
    return {};
  }
  if (name === "action") writes++;
  if (name !== "history") return api[name] ?? {};
  const thread = threads.find((t) => t.id === req.body.threadId);
  if (completedCode && thread.id === "2") {
    await new Promise((resolve) => setTimeout(resolve, 250));
    return { thread, turns: [completedCode], nextCursor: null };
  }
  if (req.body.cursor === "older")
    return {
      thread,
      turns: [
        {
          id: repeat ? "t" : "first",
          status: "completed",
          items: [
            {
              id: "a",
              type: "userMessage",
              content: [
                { type: "text", text: "早期提问" },
                { type: "image", url: "private-image" },
                {
                  type: "text",
                  text: '\n附件 "demo.txt"：\nprivate-attachment\n',
                },
              ],
            },
            { id: "b", type: "commandExecution", command: "private-command" },
            { id: "c", type: "agentMessage", text: "早期答复" },
          ],
        },
      ],
      nextCursor: null,
    };
  const items =
    thread.id === "1"
      ? Array.from({ length: 10000 }, (_, i) => ({
          type: "userMessage",
          id: String(i),
          content: [{ type: "text", text: "历史消息 " + (i + 1) }],
        }))
      : [
          {
            type: "agentMessage",
            id: "sample",
            text: "### 代码示例\n\n> 在本机运行\n\n```js\nconst answer = 42;\n```\n\n|名称|状态|\n|---|---|\n|本机|就绪|",
          },
        ];
  return {
    thread,
    usage: { last: { totalTokens: 1000 }, modelContextWindow: 100000 },
    nextCursor: "older",
    turns: [{ id: "t", status: "completed", items }],
  };
});
const browser = useFirefox
  ? await firefox.launch()
  : await chromium.launch({ executablePath: process.env.CHROMIUM });
try {
  const url = await app.listen({ port: 0, host: "127.0.0.1" });
  const page = await browser.newPage({
    viewport: { width: 1280, height: 800 },
  });
  const errors = [];
  page.on("pageerror", (e) => {
    errors.push(e.message);
    console.error(e.message);
  });
  page.setDefaultTimeout(6000);
  await chineseUI(page);
  await page.goto(url);
  await page.locator("form input").fill("fixture");
  await page.locator("form button").click();
  async function capture(name) {
    if (!process.env.BASELINE_DIR) return;
    await page.waitForTimeout(160);
    await page.screenshot({
      path: resolve(process.env.BASELINE_DIR, name + ".png"),
    });
  }
  await page.locator(".folder button[aria-expanded=false]").first().click();
  const rows = page.locator(".thread"),
    box = page.locator("textarea");
  await rows.first().click();
  await page.getByText("历史消息 10000", { exact: true }).waitFor();
  const panelElapsed = await page.getByRole("button", { name: "权限", exact: true }).evaluate(async (button) => {
    const start = performance.now();
    button.click();
    await new Promise(requestAnimationFrame);
    if (!document.querySelector(".permission-popover:popover-open")) throw Error("panel missing");
    return performance.now() - start;
  });
  console.log("10k permission panel ms:", panelElapsed);
  await page.keyboard.press("Escape");
  if (process.env.BASELINE_DIR) {
    await page.setViewportSize({ width: 1382, height: 1042 });
    await capture("long-history");
    await page.setViewportSize({ width: 1280, height: 800 });
  }
  assert.ok((await page.locator("[role=listitem]").count()) < 100);
  await box.fill("第一条草稿");
  await box.press("Home");
  await box.press("ArrowRight");
  await box.dispatchEvent("keydown", { key: "Enter", isComposing: true });
  const latest = page.locator(".latest");
  const editor = page.locator(".editor");
  const initialEditor = await editor.boundingBox();
  // A resize observer can run before the scroll event when an inline status
  // changes height in the same frame as a reader scrolls into virtual history.
  const scroller = page.locator(".scroll");
  await scroller.evaluate((el) =>
    requestAnimationFrame(() => {
      el.style.maxHeight = el.clientHeight - 10 + "px";
      el.scrollTop = 2400;
    }),
  );
  await latest.waitFor();
  await scroller.evaluate((el) => el.style.removeProperty("max-height"));
  await page.waitForTimeout(200);
  assert.deepEqual(await editor.boundingBox(), initialEditor);
  const initialJump = await latest.boundingBox();
  const usage = page.locator(".usage");
  const panel = page.locator(".usage-popover");
  const contextRects = () => page.locator(".project-context > button, .editor, .latest")
    .evaluateAll(nodes => nodes.map(node => node.getBoundingClientRect().toJSON()));
  const geometry = await contextRects();
  assert.equal(await usage.innerText(), "1%");
  await usage.click();
  await panel.waitFor();
  assert.deepEqual(await contextRects(), geometry);
  await page.keyboard.press("Escape");
  await panel.waitFor({state:"hidden"});
  assert.deepEqual(await contextRects(), geometry);
  const offset = () => page.locator(".scroll").evaluate((el) => el.scrollTop);
  const before = await offset();
  await rows.last().click();
  await page.locator(".source").waitFor();
  assert.equal(await box.inputValue(), "");
  await rows.first().locator(".draft").waitFor();
  await rows.first().click();
  await page.locator("[role=listitem]").first().waitFor();
  await page.waitForTimeout(250);
  assert.equal(await box.inputValue(), "第一条草稿");
  assert.equal(await box.evaluate((el) => el.selectionStart), 1);
  const after = await offset();
  assert.ok(Math.abs(after - before) < 3, JSON.stringify({ before, after }));
  events.write(
    "data: " +
      JSON.stringify({
        seq: 1,
        generation: "1",
        type: "run",
        payload: {
          threadId: "1",
          turnId: "live",
          usage: { last: { totalTokens: 100000 }, modelContextWindow: 100000 },
          cwd,
          items: [
            {
              id: "prompt",
              type: "userMessage",
              content: [{ text: "正在生成的提问" }],
            },
            { id: "a", type: "agentMessage", text: "开始" },
          ],
        },
      }) +
      "\n\n",
  );
  events.write(
    "data: " +
      JSON.stringify({
        seq: 2,
        generation: "1",
        type: "delta",
        payload: {
          threadId: "1",
          itemId: "a",
          turnId: "live",
          k: "text",
          delta: "输出",
        },
      }) +
      "\n\n",
  );
  await page
    .getByText("开始输出", { exact: true })
    .waitFor({ state: "attached" });
  assert.ok(Math.abs((await offset()) - after) < 3);
  await latest.locator("span").waitFor();
  await usage.getByText("100%", {exact:true}).waitFor();
  assert.equal(await usage.getAttribute("data-tone"),"critical");
  assert.deepEqual(await contextRects(),geometry);
  await usage.click();
  await panel.waitFor();
  await page.locator("header strong").click();
  await panel.waitFor({state:"hidden"});
  assert.deepEqual(await contextRects(),geometry);
  console.log("Context popover: stable controls at 1% and 100%, Escape and outside click OK");
  const jump = await latest.boundingBox();
  const composer = await editor.boundingBox();
  assert.equal(jump.width, 36);
  assert.deepEqual(jump, initialJump);
  const viewport = await page.locator(".chat-viewport").boundingBox();
  assert.equal(jump.x + jump.width / 2, viewport.x + viewport.width / 2);
  assert.equal(jump.y + jump.height, viewport.y + viewport.height - 16);
  for (const status of [
    "active",
    "paused",
    "blocked",
    "usageLimited",
    "complete",
    null,
  ]) {
    api.goal.goal = status
      ? {
          threadId: "1",
          status,
          objective: "长目标内容".repeat(100),
          timeUsedSeconds: 12,
        }
      : null;
    emit("goal", { threadId: "1" });
    if (status) {
      await page
        .locator('main > header + .goal-badge [data-status="' + status + '"]')
        .waitFor();
      assert.equal(
        (await page.locator(".goal-badge").boundingBox()).height,
        38,
      );
    } else await page.locator(".goal-badge").waitFor({ state: "detached" });
    assert.deepEqual(await latest.boundingBox(), jump);
    assert.deepEqual(await editor.boundingBox(), composer);
    assert.ok(Math.abs((await offset()) - after) < 3);
  }
  await latest.click();
  await latest.waitFor({ state: "hidden" });
  assert.deepEqual(await editor.boundingBox(), composer);
  console.log(
    "Goal changes and unread badge keep jump and editor positions stable",
  );
  await page.getByText("历史消息 10000", { exact: true }).waitFor();
  console.log("10000 rows, reading position, jump, draft and caret OK");
  await page.keyboard.press("Control+f");
  const find = page.getByLabel("查找对话正文");
  await find.fill("历史消息 51");
  await find.press("ArrowDown");
  assert.equal(await page.locator(".library .entry").nth(1).getAttribute("aria-current"),"true");
  await find.press("ArrowUp");
  await find.fill("历史消息 5123");
  await capture("thread-find");
  await page.locator(".library .entry").first().click();
  await page.waitForFunction(() => {
    const node = document.querySelector(".located");
    if (!node) return false;
    const rect = node.getBoundingClientRect(),
      area = document.querySelector(".scroll").getBoundingClientRect();
    return (
      node.textContent.includes("历史消息 5123") &&
      rect.bottom > area.top &&
      rect.top < area.bottom
    );
  });
  assert.ok((await page.locator("[role=listitem]").count()) < 100);
  await page.keyboard.press("Control+f");
  await find.fill("早期提问");
  await page.getByText("读取全部历史并搜索").click();
  await page.locator(".library .entry").first().click();
  await page.locator(".located").filter({ hasText: "早期提问" }).waitFor();
  await page.evaluate(() => {
    Object.defineProperty(navigator, "clipboard", {
      configurable: true,
      value: { writeText: async (text) => { window.copied = text; } },
    });
  });
  await page.locator(".located .user-actions button").click();
  assert.equal(
    await page.evaluate(() => window.copied),
    '早期提问\n\n附件 "demo.txt"：\nprivate-attachment\n',
  );
  console.log("virtual search jump and older page lookup OK");
  const rail = page.getByRole("navigation", { name: "对话快速跳转" });
  const olderMark = rail.getByRole("button", { name: "第 1 轮：早期提问" });
  const recentMark = rail.getByRole("button", { name: "第 2 轮：历史消息 1" });
  const bounds = await rail.boundingBox();
  assert(
    bounds.x + bounds.width <=
      (await page.locator(".scroll").boundingBox()).x + 1,
  );
  const outline = () =>
    page
      .locator(".located")
      .evaluate((el) => getComputedStyle(el).outlineStyle);
  assert.equal(await outline(), "none");
  await recentMark.click();
  await page
    .locator(".located")
    .getByText("历史消息 1", { exact: true })
    .waitFor();
  assert.equal(await outline(), "none");
  await olderMark.click();
  await page.locator(".located").filter({ hasText: "早期提问" }).waitFor();
  assert.equal(await outline(), "none");
  await page.waitForFunction(
    () =>
      document
        .querySelector('.turn-rail [aria-current="true"]')
        ?.getAttribute("title") === "早期提问",
  );
  await rail.getByRole("button", { name: "第 3 轮：正在生成的提问" }).click();
  await page
    .locator(".live-row.located")
    .getByText("正在生成的提问", { exact: true })
    .waitFor();
  assert.equal(await outline(), "none");
  await page.waitForFunction(
    () =>
      document
        .querySelector('.turn-rail [aria-current="true"]')
        ?.getAttribute("title") === "正在生成的提问",
  );
  assert.ok((await page.locator("[role=listitem]").count()) < 100);
  console.log(
    "Turn rail jumps across loaded pages and follows scroll position",
  );

  await rows.last().click();
  await page.getByText("收起", { exact: true }).click();
  assert.equal(await page.locator(".source pre").isVisible(), false);
  await page.getByText("展开", { exact: true }).click();
  await page.evaluate(() =>
    Object.defineProperty(navigator, "clipboard", {
      value: {
        writeText: async () => {
          throw Error("denied");
        },
      },
    }),
  );
  await page.getByTitle("复制代码").click();
  await page.getByText("复制失败，请手动选择").waitFor();
  await page.keyboard.press("Control+k");
  await page.locator("input[type=search]").fill("代码");
  await page.locator(".finder mark").first().waitFor();
  await page.locator("dialog button[title=关闭]").click();
  await page.locator("dialog").waitFor({ state: "hidden" });
  await page.getByTitle("对话操作").click();
  await page.getByRole("menuitem", { name: "导出 Markdown" }).click();
  if(process.env.TOOL_SHOTS) await page.locator("dialog[open]").screenshot({path:resolve(process.env.TOOL_SHOTS,"export.png")});
  repeat = true;
  await page.getByText("下载 Markdown").click();
  await page
    .locator(".library [role=alert]")
    .filter({ hasText: "分页存在重复" })
    .waitFor();
  repeat = false;
  const download = page.waitForEvent("download");
  await page.getByText("下载 Markdown").click();
  const md = await readFile(await (await download).path(), "utf8");
  assert.match(md, /早期提问[\s\S]*早期答复[\s\S]*const answer/);
  assert.doesNotMatch(
    md,
    /private-command|private-image|private-attachment|第一条草稿/,
  );
  await page.getByTitle("对话操作").click();
  await page.getByRole("menuitem", { name: "导出 Markdown" }).click();
  await page
    .getByRole("button", { name: "复制 Markdown", exact: true })
    .click();
  await page.getByRole("alert").filter({ hasText: "复制失败" }).waitFor();
  assert.equal(
    await page.getByLabel("已准备的 Markdown", { exact: true }).inputValue(),
    md,
  );
  await page.evaluate(() => {
    navigator.clipboard.writeText = async (value) => {
      window.exportedMarkdown = value;
    };
  });
  await page.getByRole("button", { name: "重新复制", exact: true }).click();
  await page.getByText("已复制 Markdown", { exact: true }).waitFor();
  assert.equal(await page.evaluate(() => window.exportedMarkdown), md);
  await page.keyboard.press("Escape");
  await rows.last().focus();
  await page.keyboard.press("Shift+F10");
  await page.getByRole("menuitem", { name: "收藏对话" }).click();
  await page.locator(".favorites .thread").waitFor();
  await page.keyboard.press("Control+k");
  const state = page.getByRole("button", { name: "状态筛选" });
  await state.click();
  await page.keyboard.press("Escape");
  await page.locator("dialog[open]").waitFor();
  assert(await state.evaluate((el) => document.activeElement === el));
  await state.press("ArrowDown");
  await page.locator(".choice-popup [role=option]:focus").waitFor();
  await page.keyboard.press("ArrowDown");
  await page.keyboard.press("Enter");
  assert.equal(await state.innerText(), "执行中");
  await page
    .locator(".finder>button[data-result]")
    .filter({ hasText: "阅读体验" })
    .waitFor();
  assert.equal(await page.locator(".finder>button[data-result]").count(), 1);
  await state.click();
  await page.getByRole("option", { name: "已收藏" }).click();
  await page
    .locator(".finder>button[data-result]")
    .filter({ hasText: "代码示例" })
    .waitFor();
  await state.click();
  await page.getByRole("option", { name: "最近打开" }).click();
  assert.match(
    await page.locator(".finder>button[data-result]").first().innerText(),
    /代码示例/,
  );
  await state.click();
  await page.getByRole("option", { name: "全部状态" }).click();
  await page.getByRole("button", { name: "更新时间" }).click();
  await page.getByRole("option", { name: "近 24 小时" }).click();
  assert.equal(await page.locator(".finder>button[data-result]").count(), 1);
  await page.getByLabel("搜索对话与命令").fill(">提示词");
  await page.keyboard.press("Enter");
  await page.getByText("定位故障", { exact: true }).click();
  assert.match(await box.inputValue(), /复现问题/);
  await box.fill("");
  await page.keyboard.press("Control+Shift+f");
  await page.getByTitle("退出专注模式").waitFor();
  await page.keyboard.press("Escape");
  await page.locator(".favorites .thread").waitFor();
  await page.keyboard.press("Control+/");
  await page.locator(".shortcuts").waitFor();
  await page.locator("dialog button[title=关闭]").click();
  await page.getByRole("button", { name: /设置/ }).click();
  await page.getByRole("button", { name: "外观与交互", exact: true }).click();
  await capture("appearance");
  await page.getByRole("switch", { name: "紧凑模式" }).click();
  await page.locator(".layout.compact").waitFor();
  await page.getByRole("switch", { name: "紧凑模式" }).click();
  await page.locator("dialog button[title=关闭]").click();
  console.log(
    "Markdown export, duplicate page rejection, favorites, filters, templates, focus and density OK",
  );
  await page.waitForTimeout(200);
  emit("run", {
    threadId: "3",
    turnId: "extra",
    cwd,
    items: [],
    title: "后台任务",
  });
  emit("request", {
    key: "approval",
    kind: "command",
    params: { threadId: "1", cwd, command: "echo sample" },
  });
  await page.getByText("1 待处理", { exact: true }).first().waitFor();
  await page.getByTitle("任务动态").click();
  await page.locator(".tasks").waitFor();
  assert.equal(await page.locator(".task").count(), 2);
  assert.match(await page.locator(".task").first().innerText(), /待处理/);
  await capture("parallel");
  emit("resolved", "approval");
  emit("done", { threadId: "3", cwd, status: "failed" });
  await page.locator(".task").filter({ hasText: "执行失败" }).waitFor();
  await page.getByText("全部标为已读").click();
  assert.equal(await page.locator(".task").count(), 1);
  await page.locator("dialog button[title=关闭]").click();
  emit("done", { threadId: "1", cwd, status: "completed" });
  await page.getByText("1 未读", { exact: true }).click();
  await page.locator(".task").filter({ hasText: "已完成" }).waitFor();
  await page.getByText("全部标为已读").click();
  await page.locator("dialog button[title=关闭]").click();
  console.log(
    "parallel tasks, approval priority, failed/completed status and read receipts OK",
  );
  const planToggle = page.getByRole("button", { name: "Plan 模式" });
  assert(await planToggle.isDisabled());
  const cliState = { online: true, generation: 1, goals: true };
  emit("state", { ...cliState, planMode: true });
  await planToggle.click();
  assert.equal(await planToggle.getAttribute("aria-pressed"), "true");
  emit("state", cliState);
  await box.fill("capability lost");
  await page.locator('.editor button[aria-description="本机 Plan 不可用，请切换默认模式"]').waitFor();
  await planToggle.click();
  assert.equal(await planToggle.getAttribute("aria-pressed"), "false");
  assert(await planToggle.isDisabled());
  assert.equal(await box.inputValue(), "capability lost");
  await box.fill("");
  console.log("CLI capability loss: exit Plan without losing draft OK");
  const resumedAt = Date.now();
  events.end();
  await page.getByText(/正在重连/).waitFor();
  await page.locator(".workspace-issue").waitFor({ state: "hidden" });
  assert.equal(reconnects.length, 2);
  await page.getByText("Local", { exact: true }).waitFor();
  assert.equal(reconnects.at(-1).seq, seq);
  assert.equal(reconnects.at(-1).token, "test");
  const elapsed = Date.now() - resumedAt;
  assert(elapsed < 5000);
  console.log("reconnected with stream cursor in", elapsed, "ms");
  seq = 0;
  emit("run", {
    threadId: "2",
    cwd,
    turnId: "stream",
    plan: [
      { step: "获取上下文", status: "completed" },
      { step: "检查", status: "inProgress" },
    ],
    explanation: "本轮任务说明",
    items: [
      { type: "agentMessage", id: "s", text: "逐字" },
      { type: "reasoning", id: "r", summary: [] },
      ...["read", "read", "search"].map((type, n) => ({
        type: "commandExecution",
        id: "call" + n,
        command: "inspect-" + n,
        commandActions: [{ type }],
        status: "completed",
        exitCode: 0,
        aggregatedOutput: "result-" + n,
      })),
      {
        type: "collabAgentToolCall",
        id: "sub",
        tool: "wait",
        status: "completed",
        agentsStates: {
          one: { status: "completed" },
          two: { status: "errored", message: "子任务失败" },
        },
      },
      {
        type: "commandExecution",
        id: "check",
        command: "check-project",
        status: "inProgress",
      },
      { type: "fileChange", id: "edit", changes: [], status: "failed" },
      {
        type: "commandExecution",
        id: "nonzero",
        command: "exit-example",
        status: "completed",
        exitCode: 2,
        aggregatedOutput: "退出错误详情",
      },
      { type: "plan", id: "p", text: "计划内容" },
    ],
  });
  for (const delta of "输出测试")
    emit("delta", {
      threadId: "2",
      itemId: "s",
      turnId: "stream",
      k: "text",
      delta,
    });
  for (const [summaryIndex, delta] of [
    [0, "摘要"],
    [1, "第二段"],
    [0, "第一段"],
  ])
    emit("delta", {
      threadId: "2",
      itemId: "r",
      turnId: "stream",
      k: "summary",
      summaryIndex,
      delta,
    });
  await page.getByText("逐字输出测试", { exact: true }).waitFor();
  await page.getByText("思考摘要", { exact: true }).click();
  await page.getByText("摘要第一段", { exact: true }).waitFor();
  await page.getByText("第二段", { exact: true }).waitFor();
  await page.getByText("本轮任务说明").waitFor();
  await page.getByText("建议计划", { exact: true }).waitFor();
  const failed = page.locator(".activity.broken");
  assert.equal(await failed.count(), 3);
  assert.equal(await page.locator(".activity.broken[open]").count(), 0);
  const failedCommand = failed.filter({ hasText: "exit-example" });
  await failedCommand
    .locator("summary")
    .getByText("失败", { exact: true })
    .waitFor();
  assert.equal(
    await failedCommand.getByText("退出错误详情", { exact: true }).isVisible(),
    false,
  );
  await failedCommand.locator("summary").click();
  await failedCommand.getByText("退出错误详情", { exact: true }).waitFor();
  assert.deepEqual(
    await failedCommand
      .locator(":scope > summary, :scope > pre")
      .evaluateAll((rows) =>
        rows.map((row) => getComputedStyle(row).fontWeight),
      ),
    ["400", "400", "400"],
  );
  const group = page.locator(".activity.grouped");
  await group.getByText("读取文件 · 2 次").click();
  await group.locator("summary").filter({ hasText: "inspect-0" }).click();
  await group.getByText("result-0", { exact: true }).waitFor();
  const colors = await page
    .locator(".activity[data-kind] > summary > svg:first-child")
    .evaluateAll(
      (icons) => new Set(icons.map((el) => getComputedStyle(el).color)).size,
    );
  assert(colors >= 4);
  await group.getByText("读取文件 · 2 次").click();
  const tool = page.locator(".activity").filter({ hasText: "check-project" });
  assert.equal(await tool.getAttribute("open"), null);
  emit("request", {
    key: "review",
    kind: "command",
    params: {
      threadId: "2",
      turnId: "stream",
      itemId: "check",
      cwd,
      command: "check-project",
    },
  });
  await tool.getByText("待审批", { exact: true }).waitFor();
  assert.notEqual(await tool.getAttribute("open"), null);
  emit("resolved", "review");
  await tool.getByText("待审批", { exact: true }).waitFor({ state: "hidden" });
  assert.equal(await tool.getAttribute("open"), null);
  console.log(
    "failed tools collapsed with details available; pending command expanded until resolved",
  );
  emit("done", { threadId: "2", cwd, status: "completed" });
  await page.locator(".execution").waitFor({ state: "hidden" });
  for (const [width, height, colorScheme] of [
    [1280, 800, "light"],
    [390, 844, "dark"],
  ]) {
    await page.setViewportSize({ width, height });
    if (width < 600) await page.getByTitle("展开侧栏").waitFor();
    await page.emulateMedia({ colorScheme });
    await page.waitForTimeout(150);
    assert.ok(
      await page.evaluate(
        () =>
          document.body.scrollWidth <= innerWidth &&
          document.querySelector("textarea").getBoundingClientRect().bottom <=
            innerHeight,
      ),
    );
    if (process.env.BASELINE_DIR)
      await page.screenshot({
        path: resolve(process.env.BASELINE_DIR, "reading-" + width + ".png"),
      });
  }
  await page.keyboard.press("Control+k");
  await page.locator(".finder>button[data-result]").first().waitFor();
  await capture("mobile-commands");
  assert(
    await page
      .locator("dialog")
      .evaluate((e) => e.scrollWidth <= e.clientWidth),
  );
  await page.locator("dialog button[title=关闭]").click();
  // Record every paint, including the gap before the completed turn is read.
  const live = { threadId: "2", turnId: "code-stream" };
  const message = {
    id: "stream-code", type: "agentMessage",
    text: "```js\nconst stable",
  };
  emit("run", { ...live, cwd, items: [message] });
  const row = '[data-row="code-stream:stream-code"]';
  const block = page.locator(row + " .source pre").first();
  await block.locator("span").first().waitFor();
  const original = await block.elementHandle();
  const frames = await page.evaluateHandle((selector) => {
    const state = { count: 0, failures: [], stopped: false };
    const sample = () => {
      const rows = document.querySelectorAll(selector);
      const token = rows[0]?.querySelector(".code-line span");
      return rows.length === 1 && token && getComputedStyle(token).color;
    };
    const color = sample();
    function check() {
      if (state.stopped) return;
      state.count++;
      if (!color || sample() !== color) state.failures.push(state.count);
      requestAnimationFrame(check);
    }
    check();
    return state;
  }, row);
  for (const delta of [" = ", "1;\n", "const b = 2;\n", "```\n", "正文\n\n", "```js\nlet c = 3;\n```"]) {
    message.text += delta;
    emit("delta", { ...live, itemId: message.id, k: "text", delta });
    await page.waitForTimeout(180);
  }
  await page.locator(row + " .source").nth(1).locator("pre span").first().waitFor();
  assert(await original.evaluate((el) => el.isConnected));
  assert.equal(await block.locator(".code-line").first().textContent(), "const stable = 1;");
  completedCode = { id: live.turnId, status: "completed", items: [message] };
  emit("done", { threadId: live.threadId, cwd, status: "completed" });
  await page.locator(".live-row" + row).waitFor({ state: "detached" });
  await block.locator("span").first().waitFor();
  assert.equal(await page.locator(row + " .source").count(), 2);
  const result = await frames.evaluate((state) => {
    state.stopped = true;
    return state;
  });
  assert(result.count > 5);
  assert.deepEqual(result.failures, []);
  console.log("Stable streamed code and delayed history handoff:", result.count, "frames OK");
  assert.equal(writes, 0);
  assert.deepEqual(errors, []);
  console.log(
    "IME, code folding, clipboard rejection, search, desktop and mobile OK",
  );
} finally {
  await browser.close();
  await app.close();
}
