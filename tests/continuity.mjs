import { createIssue } from "../packages/protocol/src/issues.mts";
// Synthetic races: no local credentials, native data, or model traffic.
import { chineseUI } from "./chinese-ui.mjs";
import Fastify from "fastify";
import assets from "@fastify/static";
import assert from "node:assert/strict";
import { resolve } from "node:path";
import { setTimeout as wait } from "node:timers/promises";
import { chromium, firefox } from "playwright";
const app = Fastify();
app.register(assets, {
  root: resolve(process.env.TEST_APP_ROOT || ".", "apps/web/dist"),
});
const cwd = "/demo";
const threads = ["one", "two"].map((id) => ({
  id,
  cwd,
  name: id,
  updatedAt: "2026-01-01",
}));
const api = {
  session: { page: "test", factor: "test" },
  status: { profile: { username: "test" } },
  preferences: { theme: "system", left: 264, right: 400 },
  projects: [{ cwd, available: true }],
  "thread-pins": { items: [] },
  list: { items: threads },
  models: [],
  account: {},
  "session-status": { defaults: {}, archived: false },
};
const turn = (n, text = "段落 " + n) => ({
  id: "turn-" + n,
  status: "completed",
  items: [
    {
      type: "userMessage",
      id: "message-" + n,
      content: [{ type: "text", text }],
    },
  ],
});
const range = (from, n) => Array.from({ length: n }, (_, i) => turn(from + i));
let lateMessage;
let reads = 0,
  olderMode = "overlap",
  actions = [],
  reply = "failure",
  receipts = [],
  connections = [],
  stream;
app.post("/api/v1/:name", async (req, res) => {
  const { name } = req.params;
  if (name === "events") {
    connections.push(req.body);
    stream = res.raw;
    res.hijack();
    stream.writeHead(200, { "Content-Type": "text/event-stream" });
    stream.write(
      "data: " +
        JSON.stringify({
          seq: 0,
          generation: String(connections.length),
          type: "sync",
          payload: {
            token: "token",
            state: { online: true, generation: connections.length },
            requests: [],
            runs: [],
          },
        }) +
        "\n\n",
    );
    return;
  }
  if (name === "run-items") {
    const bytes = Buffer.from(JSON.stringify({
      items: [{ id: "agent", type: "agentMessage", text: "分页基线" }],
    }));
    const split = bytes.indexOf("分页") + 1;
    if (!req.body.cursor)
      return { version: 1, data: bytes.subarray(0, split).toString("base64"), next: {key:"part",offset:split} };
    await wait(250);
    return { version: 1, data: bytes.subarray(split).toString("base64"), next: null };
  }
  if (name === "history") {
    const thread = threads.find((t) => t.id === req.body.threadId);
    if (thread.id === "two")
      return { thread, turns: [turn(201)], nextCursor: null };
    if (lateMessage && !req.body.cursor)
      return { thread, turns: [...range(101, 30), lateMessage], nextCursor: "previous" };
    if (!req.body.cursor)
      return { thread, turns: range(101, 30), nextCursor: "previous" };
    reads++;
    await wait(230);
    if (olderMode === "unordered")
      return { thread, turns: [turn(1), turn(32), turn(31)], nextCursor: null };
    if (olderMode === "cycle")
      return { thread, turns: [turn(1)], nextCursor: "previous" };
    if (olderMode === "invalid")
      return {
        thread: threads[1],
        turns: [turn(1, "错误线程")],
        nextCursor: null,
      };
    if (req.body.cursor === "last")
      return { thread, turns: range(1, 30), nextCursor: null };
    return {
      thread,
      turns: [...range(31, 70), turn(101, "旧边界")],
      nextCursor: "last",
    };
  }
  if (name === "action") {
    // A browser may retry a reused TCP connection before response headers.
    // Count raw requests separately from JS fetch calls and BFF execution.
    actions.push(req.body);
    await wait(350);
    if (reply === "reset") {
      res.hijack();
      res.raw.destroy();
      return;
    }
    if (reply === "gateway")
      return res.code(502).send({ error: "gateway unavailable" });
    if (reply === "denied")
      return {
        threadId: req.body.threadId,
        rejected: true,
        failure: "PRIVATE rejected",
        issue: createIssue("runtime.rejected"),
      };
    if (reply === "first-unknown")
      return {
        threadId: "two",
        failure: "PRIVATE unknown",
        issue: createIssue("operation.submissionUnknown"),
      };
    if (reply === "retry")
      return {
        threadId: "two",
        retry: "retry-handle",
        failure: "PRIVATE retry",
        issue: createIssue("runtime.rejected"),
      };
    if (reply === "lost" || reply === "unreachable") {
      res.hijack();
      res.raw.writeHead(200, { "Content-Type": "application/json" });
      res.raw.write("{");
      await wait(40);
      res.raw.destroy();
      return;
    }
    return {
      threadId: req.body.threadId,
      failure: "PRIVATE receipt",
      issue: createIssue("operation.receiptUnknown"),
    };
  }
  if (name === "receipt") {
    receipts.push(req.body);
    if (reply === "unreachable")
      return res.code(409).send({ error: "暂无回执" });
    return { threadId: actions.find((a) => a.key === req.body.key).threadId };
  }
  return api[name] ?? {};
});
const browser =
  process.env.TEST_BROWSER === "firefox"
    ? await firefox.launch()
    : await chromium.launch({ executablePath: process.env.CHROMIUM });
try {
  const origin = await app.listen({ host: "127.0.0.1", port: 0 });
  const page = await browser.newPage();
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  page.setDefaultTimeout(6000);
  await page.addInitScript(() => {
    const send = window.fetch;
    window.writes = [];
    window.fetch = (url, options) => {
      if (url === "/api/v1/action")
        window.writes.push(JSON.parse(options.body).key);
      return send(url, options);
    };
  });
  await chineseUI(page);
  await page.goto(origin);
  assert.equal(
    await page.locator("form input").getAttribute("autocomplete"),
    "one-time-code",
  );
  await page.locator("form input").fill("test");
  await page.locator("form button").click();
  const folder = page.locator(".folder button[aria-expanded]").first();
  await folder.waitFor();
  assert.equal(await folder.getAttribute("aria-expanded"), "false");
  assert.equal(await page.locator(".gate form").count(), 0);
  const editor = page.getByLabel("消息", { exact: true });
  const choices = page.getByRole("listbox", { name: "斜杠命令" });
  await editor.fill("/");
  assert((await choices.getByRole("option").count()) > 3);
  assert.equal(await choices.locator(".slash-group").count(), 6);
  assert(await choices.locator("#slash-skills").isDisabled());
  const selectedCommand = choices.locator("[aria-selected=true]");
  assert.equal(
    await selectedCommand.evaluate((el) => getComputedStyle(el).boxShadow),
    "none",
  );
  assert.notEqual(
    await selectedCommand.evaluate(
      (el) => getComputedStyle(el).backgroundColor,
    ),
    "rgba(0, 0, 0, 0)",
  );
  await editor.press("ArrowDown");
  assert.equal(
    await editor.getAttribute("aria-activedescendant"),
    "slash-resume",
  );
  await editor.press("ArrowUp");
  assert.equal(await editor.getAttribute("aria-activedescendant"), "slash-new");
  await editor.dispatchEvent("keydown", { key: "Enter", isComposing: true });
  await editor.press("Escape");
  await choices.waitFor({ state: "detached" });
  await editor.press("Enter");
  assert.equal(await editor.inputValue(), "/");
  await editor.fill("/unavailable");
  await editor.press("Enter");
  await page.locator(".slash-hint").waitFor();
  assert.equal(await editor.inputValue(), "/unavailable");
  for (const unknown of ["/cd", "/cd docs", "/vim", "/keymap"]) {
    await editor.fill(unknown);
    await editor.press("Enter");
    await page.locator(".slash-hint").waitFor();
    assert.equal(await editor.inputValue(), unknown);
  }
  for (const [query, expected] of [
    ["/go", "goal"],
    ["/GOAL", "goal"],
    ["/per", "permissions"],
    ["/权限", "permissions"],
    ["/mo", "model"],
  ]) {
    await editor.fill(query);
    assert.equal(
      await editor.getAttribute("aria-activedescendant"),
      "slash-" + expected,
    );
  }
  await editor.fill("普通消息 /new");
  assert.equal(await choices.count(), 0);
  await editor.fill("/mdl");
  await editor.press("Enter");
  assert.equal(await editor.inputValue(), "/mdl");
  await editor.press("ArrowDown");
  await editor.press("Enter");
  await page.locator(".model-picker").waitFor();
  await page.keyboard.press("Escape");
  await page.locator(".model-picker").waitFor({ state: "detached" });
  await editor.fill("/model astra");
  await editor.press("Tab");
  assert.equal(await page.getByLabel("搜索模型").inputValue(), "astra");
  await page.locator(".model-picker").waitFor();
  await page.keyboard.press("Escape");
  await page.locator(".model-picker").waitFor({ state: "detached" });
  await editor.fill("/");
  const names = await choices
    .getByRole("option")
    .evaluateAll((rows) => rows.map((row) => row.id.slice("slash-".length)));
  assert(
    !names.includes("cd") &&
      !names.includes("vim") &&
      !names.includes("keymap"),
  );
  const reviewed = new Set(
    "project new rename pwd cwd status model fast usage warnings help permissions plan goal diff review side btw agents subagents tasks ps stop worktree resume copy find history templates export recap compact fork clear init import skills mcp hooks plugins experimental memories config presets automations title statusline theme focus density window archive delete logout".split(" "),
  );
  assert(names.every((name) => reviewed.has(name)), "unexpected release command");
  assert(names.includes("model") && names.includes("help"));
  for (const name of ["resume", "config", "logout", "clear", "agents"]) {
    assert(names.includes(name), name);
  }
  await page.keyboard.press("Escape");
  await choices.waitFor({ state: "detached" });
  for (const label of ["任务中心", "预设", "搜索对话", "自动化", "已归档"]) {
    assert(
      (await page.getByRole("button", { name: new RegExp(label) }).count()) > 0,
      label,
    );
  }
  assert((await page.getByRole("button", { name: /^设置/ }).count()) > 0);
  await editor.fill("/status");
  await editor.press("Enter");
  await page.locator(".session-status-panel").waitFor();
  assert((await page.getByTitle("打开设置").count()) > 0);
  await page.keyboard.press("Escape");
  await editor.fill("/help");
  await editor.press("Enter");
  await page.locator(".shortcuts").waitFor();
  assert.match(
    await page.locator(".shortcuts").innerText(),
    /专注|搜索与命令|对话内查找/,
  );
  await page.keyboard.press("Escape");
  await page.setViewportSize({ width: 390, height: 405 });
  await editor.fill("/");
  await editor.press("ArrowUp");
  assert(
    await choices.evaluate(
      (el) =>
        el.scrollTop > 0 &&
        el.scrollWidth <= el.clientWidth &&
        el.getBoundingClientRect().bottom <= innerHeight,
    ),
  );
  await editor.fill("/diff");
  await choices.getByRole("option").click();
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.getByTitle("关闭变更面板").click();
  assert.equal(await editor.inputValue(), "");
  assert.equal(actions.length, 0);
  console.log("slash commands opened model, status and diff without sending");
  if (!(await folder.isVisible())) await page.getByTitle("展开侧栏").click();
  await folder.click();
  const tip = page.getByRole("tooltip");
  const first = page.locator("nav button.thread").first();
  const second = page.locator("nav button.thread").nth(1);
  const hidden = () => tip.waitFor({ state: "detached" });
  await first.hover();
  await wait(80);
  assert.equal(await tip.count(), 0);
  await second.hover();
  await tip.waitFor();
  assert.equal(await tip.textContent(), "two");
  assert.equal(await second.getAttribute("aria-describedby"), null);
  await page.mouse.move(600, 300);
  await hidden();

  await folder.focus();
  await page.keyboard.press("Tab");
  await page.keyboard.press("Tab");
  if (await page.locator(".project-grip:focus").count() || await page.locator(".folder button:focus").count()) await page.keyboard.press("Tab");
  assert(await first.evaluate(el => document.activeElement === el));
  await tip.waitFor();
  assert.equal(await tip.textContent(), "one");
  const tipId = await tip.getAttribute("id");
  assert(tipId);
  await second.hover();
  await page.getByRole("tooltip", { name: "two" }).waitFor();
  assert.equal(await tip.count(), 1);
  assert.notEqual(await tip.getAttribute("id"), tipId);
  await page.keyboard.press("Escape");
  await hidden();
  assert(await first.evaluate(el => document.activeElement === el));

  await first.hover();
  await tip.waitFor();
  assert.equal(await tip.getAttribute("id"), tipId);
  await page.locator("aside nav").dispatchEvent("scroll");
  await hidden();
  await second.hover();
  await page.setViewportSize({ width: 1270, height: 800 });
  await wait(350);
  assert.equal(await tip.count(), 0);
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.mouse.move(600, 300);
  console.log("sidebar tooltip: delayed hover, keyboard, exclusive ownership and dismissal OK");
  const select = async (name) =>
    page.locator("nav .thread").filter({ hasText: name }).first().click();
  const msg = (n) => page.getByText("段落 " + n, { exact: true });
  const scroll = page.locator(".scroll");
  const more = page.getByRole("button", { name: "查看更早的消息" });
  await select("one");
  await msg(130).waitFor();
  await page.getByTitle("对话操作").click();
  const menu = page.locator(".thread-menu");
  assert.match(await menu.innerText(), /重命名/);
  assert.match(await menu.innerText(), /查找|导出|分支|归档|压缩/);
  await page.keyboard.press("Escape");
  // A queue or inline issue may shrink the viewport just before a reader
  // scrolls up, while the corresponding ResizeObserver callback is pending.
  await scroll.evaluate((el) => {
    el.style.maxHeight = el.clientHeight - 10 + "px";
    el.scrollTop = 0;
  });
  await page.locator(".latest[data-visible=true]").waitFor();
  await scroll.evaluate((el) => el.style.removeProperty("max-height"));
  await page.waitForTimeout(150);
  const offset = () =>
    msg(101).evaluate(
      (el) =>
        el.getBoundingClientRect().top -
        el.closest(".scroll").getBoundingClientRect().top,
    );
  const start = await offset();
  await more.evaluate((button) => {
    button.click();
    button.click();
  });
  await page.locator('[role="listitem"]').first().waitFor();
  await page.waitForTimeout(350);
  assert.equal(reads, 1, "double-click must not submit a second read");
  assert.equal(await page.getByText("旧边界").count(), 0);
  assert.equal(
    await page
      .locator('[role="listitem"]')
      .first()
      .getAttribute("aria-setsize"),
    "100",
  );
  const after = await offset();
  assert(Math.abs(after - start) < 4, JSON.stringify({ start, after }));
  console.log(
    "short-to-virtual prepend kept the same visible row, overlap deduplicated",
  );
  await msg(100).evaluate((el) => (el.style.paddingTop = "120px"));
  await page.waitForTimeout(200);
  assert(Math.abs((await offset()) - start) < 4, "remeasure shifted anchor");
  const updated = page.waitForResponse((r) => r.url().endsWith("/history"));
  await page.evaluate(() => window.dispatchEvent(new Event("focus")));
  await updated;
  await page.waitForTimeout(300);
  assert(Math.abs((await offset()) - start) < 4, "refresh shifted anchor");
  for (const mode of ["cycle", "invalid", "unordered"]) {
    olderMode = mode;
    const completed = page.waitForResponse(
      (r) =>
        r.url().endsWith("/history") && !!r.request().postDataJSON().cursor,
    );
    await more.click();
    await completed;
    await page
      .getByRole("alert")
      .filter({ hasText: /历史|分页|线程/ })
      .waitFor();
    assert.equal(
      await page.locator('[data-issue="thread.history"]').count(),
      1,
    );
    assert.equal(await page.getByText("错误线程").count(), 0);
    assert.equal(
      await page
        .locator('[role="listitem"]')
        .first()
        .getAttribute("aria-setsize"),
      "100",
    );
  }
  olderMode = "overlap";
  await more.click();
  await select("two");
  await msg(201).waitFor();
  await page.waitForTimeout(400);
  assert.equal(await page.locator(".scroll .user").count(), 1);
  assert.equal(await page.getByRole("alert").count(), 0);
  console.log(
    "cursor loop, mismatched page and late response leave the active thread intact",
  );
  const box = page.getByLabel("消息", { exact: true }),
    send = page.getByRole("button", { name: "发送", exact: true });
  const files = page.locator("input[type=file]");
  const attach = (name, mimeType, body) =>
    files.setInputFiles({ name, mimeType, buffer: Buffer.from(body) });
  await box.fill("保留草稿");
  await attach("broken.png", "image/png", "not a png");
  await send.click();
  await page.getByRole("alert").filter({ hasText: "无法解码" }).waitFor();
  assert.equal(await box.inputValue(), "保留草稿");
  assert.equal(actions.length, 0);
  await page.getByTitle("移除附件").click();
  await attach("note.txt", "text/plain", "ok");
  await send.click();
  await box.fill("新编辑的文字");
  await page
    .getByRole("status")
    .filter({ hasText: "没有可确认的回执" })
    .waitFor();
  assert.equal(await page.getByText(/PRIVATE/).count(), 0);
  assert.equal(await box.inputValue(), "新编辑的文字");
  assert.equal(await page.getByTitle("移除附件").count(), 1);
  await select("one");
  assert.equal(await page.getByTitle("移除附件").count(), 0);
  await select("two");
  assert.equal(await box.inputValue(), "新编辑的文字");
  await page.getByTitle("移除附件").click();
  await select("one");
  await msg(130).waitFor();
  reply = "lost";
  await box.fill("丢包后核对回执");
  await send.click();
  await page.waitForFunction(() =>
    document.querySelector(".outgoing[aria-busy=false]"),
  );
  assert.equal(actions.length, 2);
  assert.deepEqual(receipts, [{ key: actions[1].key }]);
  console.log(
    "attachment decode failure, in-flight edits and receipt-only recovery OK",
  );
  reply = "reset";
  await box.fill("响应头之前断开");
  await send.click();
  await page.locator(".outgoing[aria-busy=false]").filter({ hasText: "响应头之前断开" }).waitFor();
  assert.deepEqual(
    await page.evaluate(() => window.writes),
    actions.slice(0, 3).map((a) => a.key),
  );
  assert(actions.slice(2).every((a) => a.key === actions[2].key));
  assert.deepEqual(
    receipts.map((r) => r.key),
    [actions[1].key, actions[2].key],
  );
  const frame = (seq, type, payload) =>
    stream.write(
      "data: " +
        JSON.stringify({ seq, type, generation: "1", payload }) +
        "\n\n",
    );
  const execution = page.locator(".execution");
  const run = { threadId: "one", turnId: "active", cwd };
  const paging = page.waitForRequest((r) =>
    r.url().endsWith("/run-items") && !!r.postDataJSON().cursor);
  frame(1, "run", { ...run, version: 1 });
  await paging;
  frame(2, "delta", { ...run, version: 2, itemId: "agent", k: "text", delta: "实时追加" });
  await page.getByText("分页基线实时追加", {exact:true}).waitFor();
  await execution.getByText("正在处理").waitFor();
  await first.getByText("执行中", { exact: true }).waitFor();
  assert.equal(await execution.locator(".execution-time").count(), 0);
  const startedAtMs = Date.now() - 81000;
  const command = { id: "cmd", type: "commandExecution", status: "inProgress", command: "cat demo" };
  frame(3, "run", {
    ...run, startedAtMs, version: 3,
    patch: { item: { ...command, commandActions: [{ type: "read", name: "demo" }] } },
  });
  await execution.getByText("正在读取文件").waitFor();
  assert.match(await execution.locator(".execution-time").innerText(), /^1m 2\ds$/);
  frame(4, "run", { ...run, startedAtMs, version: 4, patch: {item:command} });
  await execution.getByText("正在运行命令").waitFor();
  frame(5, "request", {
    key: "stale",
    kind: "command",
    params: { threadId: "one", cwd, command: "echo test" },
  });
  await page.locator(".approval").waitFor();
  await first.getByText("待处理", { exact: true }).waitFor();
  const before = reads;
  await more.click();
  await page.getByText("正在加载历史…").waitFor();
  frame(7, "refresh", {});
  await page.locator(".approval").waitFor({ state: "hidden" });
  await page
    .getByText(/正在重连/)
    .first()
    .waitFor();
  await page
    .getByRole("status")
    .filter({ hasText: "本机服务已重启" })
    .waitFor();
  assert.deepEqual(connections, [
    {},
    { last: { seq: 5, generation: "1", token: "token" } },
  ]);
  assert.equal(reads, before + 1);
  assert.equal(await page.locator('[role="listitem"]').count(), 0);
  assert.equal((await page.evaluate(() => window.writes)).length, 3);
  console.log(
    "early reset, sequence gap, stale approval and pending page invalidation OK",
  );
  await page.keyboard.press("Control+Shift+o");
  await page.getByTitle("对话操作").waitFor({ state: "hidden" });
  await box.fill("新会话第一条");
  await attach("draft.txt", "text/plain", "draft");
  reply = "first-unknown";
  await send.click();
  await box.fill("仍在输入的下一条");
  await page
    .getByRole("status")
    .filter({ hasText: "发送结果待核对" })
    .waitFor();
  assert.equal(
    await box.inputValue(),
    "仍在输入的下一条",
    "uncertain first turn must not replace current edits",
  );
  assert.equal(await page.getByTitle("移除附件").count(), 1);
  assert(await send.isDisabled());
  await box.press("Enter");
  await page.getByRole("button", { name: "查看相关对话" }).click();
  await msg(201).waitFor();
  assert.equal(await box.inputValue(), "新编辑的文字");
  assert.equal(await page.getByTitle("移除附件").count(), 0);
  await page.keyboard.press("Control+Shift+o");
  await page.getByRole("button", { name: "已核对历史" }).click();
  assert.equal(await box.inputValue(), "仍在输入的下一条");
  assert.equal((await page.evaluate(() => window.writes)).length, 4);
  reply = "retry";
  await send.click();
  await page
    .getByRole("alert")
    .filter({ hasText: "CLI 未接受当前操作" })
    .waitFor();
  const repeat = page.getByTitle("重试发送首条消息", { exact: true });
  assert(await repeat.isEnabled());
  reply = "unreachable";
  await repeat.click();
  await page.getByRole("button", { name: "再次核对回执" }).waitFor();
  const key = actions.at(-1).key;
  assert.equal(actions.at(-1).retry, "retry-handle");
  assert.deepEqual(receipts.at(-1), { key });
  await box.fill("等待核对时的新文字");
  await attach("next.txt", "text/plain", "new");
  assert.equal(await page.getByTitle("移除附件").count(), 2);
  await page.setViewportSize({ width: 320, height: 568 });
  await page.waitForFunction(() => {
    const receipt = document.querySelector(".receipt");
    return !!receipt && receipt.scrollWidth <= receipt.clientWidth + 1;
  });
  await page.setViewportSize({ width: 1280, height: 720 });
  await page.getByTitle("展开侧栏").click();
  await select("one");
  await msg(130).waitFor();
  assert.equal(await page.getByText("再次核对回执").count(), 0);
  await page.keyboard.press("Control+Shift+o");
  await box.press("Enter");
  reply = "confirmed";
  await page.getByRole("button", { name: "再次核对回执" }).click();
  await page.getByText("再次核对回执").waitFor({ state: "hidden" });
  const confirmed = page
    .getByRole("status")
    .filter({ hasText: "已确认原请求成功，未重复发送" });
  await confirmed.waitFor();
  assert.equal(await confirmed.locator(".issue-progress").count(), 0);
  assert.deepEqual(receipts.slice(-2), [{ key }, { key }]);
  assert.equal((await page.evaluate(() => window.writes)).length, 6);
  assert.equal(await box.inputValue(), "等待核对时的新文字");
  console.log(
    "uncertain first turn, explicit retry and original-key receipt check preserve per-draft edits",
  );
  assert.equal(await page.getByTitle("移除附件").count(), 1);
  assert.match(await page.getByTitle("移除附件").innerText(), /next.txt/);
  await select("one");
  await msg(130).waitFor();
  reply = "denied";
  await box.fill("第一条草稿");
  await attach("first.txt", "text/plain", "preserve me");
  await send.click();
  await box.fill("之后编辑的草稿");
  await page
    .getByRole("alert")
    .filter({ hasText: "CLI 未接受当前操作" })
    .waitFor();
  assert.equal(await box.inputValue(), "之后编辑的草稿");
  assert.equal(await page.getByTitle("移除附件").count(), 0);
  const insert = page.getByRole("button", { name: "插入原消息" });
  const chips = page.getByTitle("移除附件");
  await files.setInputFiles(
    Array.from({ length: 8 }, (_, i) => ({
      name: "later-" + i + ".txt",
      mimeType: "text/plain",
      buffer: Buffer.from("later"),
    })),
  );
  await insert.click();
  await page.getByRole("alert").filter({ hasText: "最多 8" }).waitFor();
  assert.equal(await box.inputValue(), "之后编辑的草稿");
  assert.equal(await chips.count(), 8);
  await chips.last().click();
  await insert.click();
  assert.equal(await box.inputValue(), "第一条草稿\n之后编辑的草稿");
  assert.equal(await chips.count(), 8);
  assert.match(await chips.first().innerText(), /first\.txt/);
  assert.match(await chips.last().innerText(), /later-6\.txt/);
  for (let i = 0; i < 8; i++) await chips.last().click();
  console.log("Restoring a rejected message merges files or leaves both drafts intact at the limit");
  await box.fill("明确拒绝");
  await send.click();
  await page
    .getByRole("alert")
    .filter({ hasText: "CLI 未接受当前操作" })
    .waitFor();
  assert(await send.isEnabled());
  const checked = page.waitForResponse((r) => r.url().endsWith("/receipt"));
  reply = "gateway";
  await send.click();
  await select("two");
  await msg(201).waitFor();
  assert.equal((await checked).status(), 200);
  await page
    .locator("button:enabled")
    .filter({ hasText: "已核对历史" })
    .waitFor();
  assert(
    await send.isDisabled(),
    "other thread still has a separate unconfirmed send",
  );
  assert.equal(await box.inputValue(), "新编辑的文字");
  assert.deepEqual(receipts.at(-1), { key: actions.at(-1).key });
  assert.equal((await page.evaluate(() => window.writes)).length, 9);
  await select("one");
  assert.equal(await box.inputValue(), "");
  console.log(
    "later files preserved, explicit refusal and 502 receipt while away OK",
  );
  // A later history read can prove acceptance after both HTTP calls failed.
  // Retyping identical text belongs to a different draft.
  reply = "unreachable";
  const repeated = "same text, new draft";
  await box.fill(repeated);
  await send.click();
  const check = page.getByRole("button", { name: "再次核对回执" });
  await check.waitFor();
  const lateKey = actions.at(-1).key;
  await box.fill("");
  await box.fill(repeated);
  lateMessage = turn(131, repeated);
  lateMessage.items[0].clientId = "not-this-request";
  const refreshHistory = async () => {
    const updated = page.waitForResponse((r) => r.url().endsWith("/history"));
    await page.evaluate(() => window.dispatchEvent(new Event("focus")));
    await updated;
  };
  await refreshHistory();
  await page.locator(".scroll .user").filter({ hasText: repeated }).waitFor();
  assert(await check.isVisible());
  lateMessage.items[0].clientId = lateKey;
  await refreshHistory();
  await check.waitFor({ state: "hidden" });
  assert.equal(await box.inputValue(), repeated);
  assert.equal((await page.evaluate(() => window.writes)).length, 10);
  assert.equal(await page.locator(".scroll .user").filter({ hasText: repeated }).count(), 1);
  console.log("Late history confirms only its original key and preserves a retyped identical draft");
  assert.deepEqual(errors, []);
} finally {
  await browser.close();
  await app.close();
}
