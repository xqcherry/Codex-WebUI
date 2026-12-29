import {
  sampleMarkdown,
  checkMarkdown,
  checkTasks,
} from "./markdown-layout-browser.mjs";
// Real CLI, BFF, persistence and browser; only Responses inference is loopback.
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { once } from "node:events";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { localBrowser } from "./local-browser.mjs";

const legacy = JSON.stringify({
  version: 1,
  value: { theme: "system", left: 260, right: 412 },
});
const requests = [];
const actions = [];
const replies = new Map();
const fence = (lang, data) =>
  [
    "\x60\x60\x60" + lang,
    typeof data === "string" ? data : JSON.stringify(data),
    "\x60\x60\x60",
  ].join("\n");
const sample = {
  title: "三个月销量",
  type: "line",
  labels: ["一月", "二月", "三月"],
  series: [{ name: "销量", values: [80, 120, 90] }],
  unit: "件",
};
const steps = {
  title: "观察曲线",
  items: [
    { label: "开始", text: "设置本金" },
    { label: "结束", text: "查看收益" },
  ],
};
replies.set(
  "first",
  [
    "## 复利如何增长？",
    "复利会把**利息变成下一年的本金**。以下为示例，年利率是 $r=10\\%$。标价 $10 和 $20 是普通文本。价格区间 $10–$20。",
    "$$A=P(1+r)^n$$",
    fence("interactive", {
      title: "复利增长模拟器",
      kind: "compoundInterest",
      principal: 100,
      rate: 10,
      years: 2,
    }),
    "当本金是 100 时，第二年年末是 **121**。比较一年和两年的结果，观察利息在第二年带来的额外收益。",
    fence(
      "mermaid",
      "sequenceDiagram\n    participant A as 本金\n    participant B as 余额\n    A->>B: 结算利息\n    B-->>A: 继续复投",
    ),
    fence("chart", sample),
    "Example first",
    sampleMarkdown,
  ].join("\n\n"),
);
replies.set(
  "second",
  [
    fence("diagram", {
      title: "请求链路",
      nodes: [
        { id: "a", label: "浏览器" },
        { id: "b", label: "服务端" },
      ],
      edges: [{ from: "a", to: "b", label: "请求" }],
    }),
    fence("timeline", steps),
    fence("steps", steps),
    fence("comparison", {
      title: "对比",
      columns: ["单利", "复利"],
      rows: [{ label: "两年后", values: ["120", "121"] }],
    }),
    fence("metrics", {
      title: "余额",
      items: [{ label: "年末", value: 121, unit: "元" }],
    }),
    fence("callout", {
      kind: "tip",
      title: "假设",
      text: "固定年利率，不计税费。",
    }),
    "![外部图片](https://images.example.invalid/pixel.png)",
    "![附件预览](pixel.png)",
    fence("chart", { ...sample, series: [{ name: "bad", values: [1] }] }),
    fence("mermaid", "flowchart LR\nclick A javascript:alert(1)"),
    "Example second",
    sampleMarkdown,
  ].join("\n\n"),
);
replies.set("work", fence("chart", sample) + "\n\nExample work");
const prefix =
  [
    "[^1]: 开头定义的脚注",
    "## 流式回答",
    ...Array.from(
      { length: 25 },
      (_, i) => "第 " + i + " 段：在上方阅读时，后续图形就绪不应强制跳回底部。",
    ),
    "| 年份 | 金额 |\n| --- | ---: |\n| 1 | 110 |\n| 2 | 121 |",
    "- [ ] 观察\n  - [x] 比较\n  - 计算",
    fence("python", "print('$10')\n\nprint('$20')"),
  ].join("\n\n") + "\n\n";
const held = prefix + fence("chart", { ...sample, type: "bar" });
const hold = Promise.withResolvers();
const finish = Promise.withResolvers();
const stop = Promise.withResolvers();
replies.set(
  "more",
  [
    fence("chart", { ...sample, type: "pie" }),
    fence("chart", { ...sample, type: "radar" }),
    fence("chart", {
      title: "散点",
      type: "scatter",
      series: [
        {
          name: "样本",
          values: [
            [1, 2],
            [2, 1],
          ],
        },
      ],
    }),
    fence(
      "mermaid",
      "stateDiagram-v2\n[*] --> Idle\nIdle --> Active\nActive --> Idle",
    ),
    fence("interactive", { kind: "linear", slope: 2, intercept: 3 }),
    fence("interactive", { kind: "power", exponent: 2 }),
    "公式 \\(x^2 + y^2\\) 和 $2 + 2$，代码 \x60$10 and $20\x60。",
    "\\[x=\\frac{1}{2}\\]",
    fence("chart example", sample),
    "Example more",
    '\x60\x60\x60chart\n{"truncated":true',
  ].join("\n\n"),
);
const model = createServer(async (req, res) => {
  if (req.method !== "POST" || req.url !== "/v1/responses")
    return res.writeHead(404).end();
  const body = JSON.parse(Buffer.concat(await Array.fromAsync(req)).toString());
  const question = body.input.at(-1).content[0].text;
  const title =
    !body.tools?.length && question.startsWith("Generate a concise");
  if (!title) requests.push(body);
  const n = title ? "title" : requests.length,
    id = "response_" + n;
  const text =
    question === "hold" || question === "stop"
      ? held + "\n\nresult-" + n + "[^1]"
      : (replies.get(question) ?? "result-" + n);
  res.writeHead(200, { "Content-Type": "text/event-stream" });
  const event = (obj) => res.write("data: " + JSON.stringify(obj) + "\n\n");
  event({ type: "response.created", response: { id } });
  if (question === "hold" || question === "stop") {
    const item_id = "msg_" + n;
    event({
      type: "response.output_item.added",
      output_index: 0,
      item: {
        id: item_id,
        type: "message",
        role: "assistant",
        status: "in_progress",
        content: [],
      },
    });
    const delta = (delta) =>
      event({
        type: "response.output_text.delta",
        output_index: 0,
        item_id,
        content_index: 0,
        delta,
      });
    delta(held.slice(0, -4));
    await (question === "stop" ? stop.promise : hold.promise);
    delta(text.slice(held.length - 4));
    if (question === "hold") await finish.promise;
  }
  for (const event of [
    {
      type: "response.output_item.done",
      output_index: 0,
      item: {
        type: "message",
        role: "assistant",
        id: "msg_" + n,
        status: "completed",
        content: [{ type: "output_text", text }],
      },
    },
    { type: "response.completed", response: { id, status: "completed" } },
  ])
    res.write("data: " + JSON.stringify(event) + "\n\n");
  res.end();
});
model.listen(0, "127.0.0.1");
await once(model, "listening");

try {
  await localBrowser(
    async ({ page, l, click, home, restart }) => {
      const errors = [];
      page.once("close", () => {
        hold.resolve();
        finish.resolve();
        stop.resolve();
      });
      page.on("pageerror", (e) => {
        if (page.url() !== "about:blank") errors.push(e.message);
      });
      page.on("request", (req) => {
        if (req.url().includes("images.example.invalid"))
          errors.push("external image fetched");
        if (req.url().endsWith("/api/v1/action"))
          actions.push(req.postDataJSON());
      });
      const input = page.getByLabel("消息", { exact: true });
      const selector = page.getByRole("button", {
        name: "表达模式",
        exact: true,
      });
      const toggle = page.getByRole("switch", { name: "聊天模式" });
      async function settings() {
        if (await page.getByTitle("展开侧栏", { exact: true }).isVisible())
          await click("展开侧栏");
        await page.getByRole("button", { name: /^设置/ }).click();
        await page
          .getByRole("navigation", { name: "设置分类" })
          .getByRole("button", { name: "外观与交互" })
          .click();
        await toggle.waitFor();
      }
      async function choose(name) {
        await selector.click();
        await page.getByRole("option", { name, exact: true }).click();
        await l(".expression-selector .choice-trigger")
          .filter({ hasText: name })
          .waitFor();
      }
      async function send(question, wait = true) {
        await input.fill(question);
        const submitted = page.waitForResponse((r) =>
          r.url().endsWith("/action"),
        );
        await input.press("Enter");
        const response = await submitted;
        assert.ok(response.ok(), await response.text());
        const result = await response.json();
        assert(!result.failure, result.failure);
        if (wait) {
          await page
            .getByTitle("停止", { exact: true })
            .waitFor({ state: "hidden" });
          await l(".scroll article")
            .filter({
              hasText: replies.get(question)
                ? "Example " + question
                : "result-" + requests.length,
            })
            .last()
            .waitFor();
        }
        return result.threadId;
      }
      const assets = () =>
        page.evaluate(
          () =>
            performance
              .getEntriesByType("resource")
              .filter((r) =>
                /\/(?:chat-(?:answer|block|chart|diagram|math)-|KaTeX)/i.test(
                  r.name,
                ),
              ).length,
        );
      assert.equal(await assets(), 0);
      assert.equal(await selector.count(), 0);
      await settings();
      assert.equal(await toggle.getAttribute("aria-checked"), "false");
      await page.route(
        "**/api/v1/chat-mode",
        (route) => route.fulfill({ status: 409, json: { error: "保存失败" } }),
        { times: 1 },
      );
      await toggle.click();
      await l('[data-issue="operation.conflict"]').waitFor();
      assert.equal(
        await page.getByText("保存失败", { exact: true }).count(),
        0,
      );
      assert.equal(await toggle.getAttribute("aria-checked"), "false");
      await toggle.click();
      await page.getByRole("button", { name: "回答详细程度" }).click();
      await page.getByRole("option", { name: "详细", exact: true }).click();
      await page.getByRole("switch", { name: "视觉辅助" }).waitFor();
      for (const width of [390, 320]) {
        await page.setViewportSize({ width, height: 844 });
        const labels = await toggle.evaluate((button) =>
          Array.from(
            button.closest("section").querySelectorAll(".setting-label small"),
            (label) => [label.clientWidth, label.scrollWidth],
          ),
        );
        assert.equal(labels.length, 3);
        assert(
          labels.every(([w, content]) => w > 0 && content <= w + 1),
          "Setting text overlaps controls at " +
            width +
            ": " +
            JSON.stringify(labels),
        );
      }
      await page.setViewportSize({ width: 1280, height: 800 });
      await page.keyboard.press("Escape");
      await selector.waitFor();
      for (const width of [390, 320, 1280]) {
        await page.setViewportSize({ width, height: 800 });
        await page.waitForTimeout(200);
        if (process.env.CHAT_SHOTS)
          await page.screenshot({
            path: join(process.env.CHAT_SHOTS, "composer-" + width + ".png"),
          });
        const dims = await l(".editor footer").evaluate((el) => [
          el.clientWidth,
          el.scrollWidth,
          ...[...el.children]
            .filter((c) => c.getBoundingClientRect().height)
            .map((c) =>
              Math.round(
                c.getBoundingClientRect().y +
                  c.getBoundingClientRect().height / 2,
              ),
            ),
        ]);
        assert(dims[1] <= dims[0] + 1, JSON.stringify(dims));
        assert(
          Math.max(...dims.slice(2)) - Math.min(...dims.slice(2)) <= 3,
          JSON.stringify(dims),
        );
      }
      // Both charts share a lazy module. Two consecutive download failures
      // must leave the diagram readable and share each automatic retry.
      let chartLoads = 0;
      await page.route("**/chat-chart-*.js", (route) =>
        ++chartLoads <= 2 ? route.abort() : route.continue(),
      );
      const id = await send("first");
      assert.equal(actions[0].expressionMode, "chat");
      assert.equal(requests[0].input.at(-1).content[0].text, "first");
      assert.match(
        JSON.stringify(requests[0].input.at(-2)),
        /webui_chat.*in depth/,
      );
      const first = l(".chat-answer").filter({ hasText: "Example first" });
      const interactive = first.locator('[data-component="interactive"]');
      const failures = first.locator(".visual-error");
      await first.locator(".diagram-viewport img").waitFor();
      assert.equal(
        await first.getByRole("button", { name: "重新绘制" }).count(),
        0,
      );
      await interactive.locator(".chat-chart canvas").waitFor();
      await first.locator('[data-component="chart"] canvas').waitFor();
      assert.equal(chartLoads, 3);
      assert.equal(await failures.count(), 0);
      await first.locator(".chat-equation .katex").waitFor();
      assert.equal(await first.locator(".katex").count(), 2);
      assert((await first.innerText()).includes("$10 和 $20"));
      assert.equal(
        await interactive.locator(".experiment-readout strong").innerText(),
        "121",
      );
      const years = interactive.getByRole("slider", { name: "年数" });
      await years.press("ArrowRight");
      assert.equal(
        await interactive.locator(".experiment-readout strong").innerText(),
        "133.1",
      );
      await interactive.getByText("恢复默认").click();
      assert.equal(
        await interactive.locator(".experiment-readout strong").innerText(),
        "121",
      );
      await interactive.getByTitle("放大查看").click();
      await interactive.locator("dialog[open] canvas").waitFor();
      await page.keyboard.press("Escape");
      await interactive.locator("dialog").waitFor({ state: "hidden" });
      assert(
        await interactive
          .getByTitle("放大查看")
          .evaluate((el) => el === document.activeElement),
      );
      await interactive.getByTitle("查看源码").click();
      await interactive.locator("pre").waitFor();
      await interactive.getByTitle("查看源码").click();
      assert.equal(requests.length, 1);
      for (const [width, colorScheme] of [
        [1280, "light"],
        [375, "light"],
        [390, "dark"],
        [768, "light"],
        [1440, "dark"],
        [1280, "dark"],
      ]) {
        await page.setViewportSize({ width, height: 850 });
        await page.emulateMedia({ colorScheme });
        await checkMarkdown(first);
        await interactive.scrollIntoViewIfNeeded();
        await page.waitForTimeout(250);
        assert(
          await l(".scroll").evaluate(
            (el) => el.scrollWidth <= el.clientWidth + 1,
          ),
        );
        if (process.env.CHAT_SHOTS)
          await page.screenshot({
            path: join(
              process.env.CHAT_SHOTS,
              "chart-" + width + colorScheme + ".png",
            ),
          });
      }
      if (await page.getByTitle("展开侧栏", { exact: true }).isVisible())
        await click("展开侧栏");
      await send("second");
      const second = l(".chat-answer").filter({ hasText: "Example second" });
      await second.locator(".diagram-viewport img").waitFor();
      await second.locator(".chat-image img").waitFor();
      assert.equal(await second.locator(".chat-visual").count(), 6);
      assert.equal(await second.locator(".visual-error").count(), 2);
      assert.equal(await second.locator("img[src^=http]").count(), 0);
      await checkMarkdown(second);
      await second.locator(".chat-image").click();
      await l(".chat-lightbox[open]").waitFor();
      await page.keyboard.press("Escape");
      assert.match(JSON.stringify(requests[1].input.at(-2)), /webui_chat/);
      const opened = page.waitForEvent("popup");
      await page.evaluate(() => {
        window.open(location.href, "_blank");
      });
      const other = await opened;
      other.setDefaultTimeout(8000);
      const otherChoice = other.locator(".expression-selector .choice-trigger");
      await otherChoice.filter({ hasText: "聊天" }).waitFor();
      await input.fill("keep my draft");
      await choose("工作");
      await otherChoice.filter({ hasText: "工作" }).waitFor();
      await otherChoice.click();
      await other.getByRole("option", { name: "聊天", exact: true }).click();
      await otherChoice.filter({ hasText: "聊天" }).waitFor();
      await other.close();
      // A global change in the other tab must not override this thread.
      assert.equal(await selector.getAttribute("aria-description"), "工作");
      assert.equal(await input.inputValue(), "keep my draft");
      await send("work");
      assert.equal(actions[2].expressionMode, "work");
      assert(!JSON.stringify(requests[2].input.at(-2)).includes("webui_chat"));
      const saved = JSON.parse(
        await readFile(join(home, "webui", "expressions.json"), "utf8"),
      );
      assert.equal(Object.keys(saved.value.threads[id].turns).length, 2);
      assert(!JSON.stringify(saved).includes("first"));
      assert.equal(saved.value.threads[id].mode, "work");
      assert.equal(saved.value.preferences.lastMode, "chat");
      assert.equal(
        await readFile(join(home, "webui", "preferences.json"), "utf8"),
        legacy,
      );
      // Stop the BFF only after the native history has replaced the live row.
      await l(".short-history article")
        .filter({ hasText: "Example work" })
        .waitFor();
      const listed = page.waitForResponse(
        async (res) =>
          res.url().endsWith("/api/v1/list") &&
          res.ok() &&
          (await res.json()).items.some((thread) => thread.id === id),
      );
      await restart();
      await page.evaluate(() => window.dispatchEvent(new Event("focus")));
      await listed;
      const project = page.getByRole("button", {
        name: "project",
        exact: true,
      });
      if ((await project.getAttribute("aria-expanded")) !== "true")
        await project.click();
      await l("aside button.thread").first().click();
      await l(".scroll article").filter({ hasText: "Example work" }).waitFor();
      await interactive.locator("canvas").waitFor();
      assert.equal(
        await l(".scroll article:not(.chat-answer) .chat-visual").count(),
        0,
      );
      assert.equal(await selector.getAttribute("aria-description"), "工作");
      await choose("聊天");
      await send("hold", false);
      const live = l(".live-row .chat-answer").filter({ hasText: "流式回答" });
      await live.locator(".rendering").waitFor();
      async function checkActivity() {
        const status = l(".scroll .execution");
        await status.waitFor({ state: "attached" });
        assert.equal(await status.count(), 1);
        assert.equal(await status.getByRole("status").count(), 0);
        const a = await live.boundingBox();
        const b = await live.locator(".rendering").boundingBox();
        assert(a && b);
        assert(Math.abs(a.x - b.x) <= 1, "status aligns with answer text");
        assert(b.x + b.width <= page.viewportSize().width);
      }
      await checkActivity();
      assert(!(await live.innerText()).includes('"values"'));
      assert.equal(await live.locator("table").count(), 1);
      assert.equal(await live.locator("li li").count(), 2);
      await checkTasks(live);
      assert((await live.innerText()).includes("print('$10')"));
      await page.setViewportSize({ width: 320, height: 660 });
      await input.fill("queued");
      await page.waitForTimeout(200);
      await checkActivity();
      if (process.env.CHAT_SHOTS)
        await page.screenshot({
          path: join(process.env.CHAT_SHOTS, "active-320.png"),
        });
      await l(".editor .model-control .compact-model").waitFor();
      const modelBox = await l(".editor .model-control").boundingBox();
      assert(modelBox.width >= 32);
      const bounds = await l(".editor footer").evaluate((el) => [
        el.clientWidth,
        el.scrollWidth,
        el.clientHeight,
      ]);
      assert(
        bounds[1] <= bounds[0] + 1 && bounds[2] < 60,
        JSON.stringify(bounds),
      );
      await page.setViewportSize({ width: 1280, height: 850 });
      assert(
        await l(".editor footer")
          .getByRole("button", { name: "加入队列" })
          .isDisabled(),
      );
      await choose("工作");
      const queued = page.waitForResponse((res) =>
        res.url().endsWith("/action"),
      );
      await l(".editor footer")
        .getByRole("button", { name: "加入队列" })
        .click();
      const ack = await queued;
      assert(ack.ok(), await ack.text());
      assert.equal(actions.at(-1).op, "enqueue");
      assert.equal(actions.at(-1).expressionMode, "work");
      await l(".message-queue").getByText("queued").waitFor();
      // Let the queue's resize and bottom-follow settle before scrolling up.
      await page.evaluate(
        () =>
          new Promise((r) =>
            requestAnimationFrame(() => requestAnimationFrame(r)),
          ),
      );
      const anchor = page.getByText(/^第 10 段/);
      await anchor.evaluate((el) => el.scrollIntoView({ block: "center" }));
      await l(".latest[data-visible=true]").waitFor();
      const y = (await anchor.boundingBox()).y;
      hold.resolve();
      await live.getByText(/result-4/).waitFor({ state: "attached" });
      assert.equal(await live.locator("[data-footnote-ref]").count(), 1);
      finish.resolve();
      const done = l(".chat-answer").filter({ hasText: "result-4" });
      await done.locator("canvas").waitFor();
      await l(".scroll article").filter({ hasText: "result-5" }).waitFor();
      assert.equal(requests[4].input.at(-1).content[0].text, "queued");
      assert(!JSON.stringify(requests[4].input.at(-2)).includes("webui_chat"));
      assert(
        Math.abs((await anchor.boundingBox()).y - y) < 10,
        "reading position changed from " +
          y +
          " to " +
          (await anchor.boundingBox()).y,
      );
      await l(".latest[data-visible=true]").click();
      assert.equal(await done.count(), 1);
      assert.equal(await done.locator("[data-footnote-ref]").count(), 1);
      assert.equal(
        await l(".chat-answer").filter({ hasText: "result-5" }).count(),
        0,
      );
      await settings();
      await toggle.click();
      await page.keyboard.press("Escape");
      await selector.waitFor({ state: "detached" });
      await send("normal");
      assert.equal(await l(".chat-answer").count(), 0);
      assert(!("expressionMode" in actions.at(-1)));
      assert(
        !JSON.stringify(requests.at(-1).input.at(-2)).includes("webui_chat"),
      );
      assert.equal(requests.length, 6);
      await settings();
      await toggle.click();
      await page.keyboard.press("Escape");
      await selector.waitFor();
      assert.equal(await selector.getAttribute("aria-description"), "工作");
      await interactive.locator("canvas").waitFor();
      await choose("聊天");
      await send("more");
      const more = l(".chat-answer").filter({ hasText: "Example more" });
      await more.locator(".diagram-viewport img").waitFor();
      await more.locator(".chat-chart canvas").nth(4).waitFor();
      await more.locator(".katex").nth(2).waitFor();
      assert.equal(await more.locator(".chat-visual").count(), 6);
      assert.equal(await more.locator(".visual-error").count(), 0);
      assert((await more.innerText()).includes("truncated"));
      assert.equal(await more.locator(".rendering").count(), 0);
      await more.locator("summary").first().click();
      assert((await more.locator("table").first().innerText()).includes("120"));
      await settings();
      await page.getByRole("switch", { name: "视觉辅助" }).click();
      await page.keyboard.press("Escape");
      await send("text");
      assert(
        !requests
          .at(-1)
          .input.at(-2)
          .content[0].text.includes("compoundInterest"),
      );
      assert.equal(requests.length, 8);
      await settings();
      await page.getByRole("switch", { name: "视觉辅助" }).click();
      await page.keyboard.press("Escape");
      await send("stop", false);
      await l(".live-row .rendering").waitFor();
      await click("停止");
      const partial = l("article:has(.partial-reply)");
      await partial.waitFor();
      stop.resolve();
      assert((await partial.innerText()).includes("流式回答"));
      assert((await partial.innerText()).includes("values"));
      assert.equal(await partial.locator(".rendering").count(), 0);
      await send("after");
      assert.equal(await partial.count(), 1);
      assert.equal(requests.length, 10);
      assert.deepEqual(errors, []);
      console.log(
        "Chat mode: CLI context, draft, work reset, preferences, history, mobile and disable OK",
      );
    },
    async ({ home, cwd }) => {
      await mkdir(join(home, "webui"), { recursive: true, mode: 0o700 });
      await writeFile(join(home, "webui", "preferences.json"), legacy, {
        mode: 0o600,
      });
      await writeFile(
        join(cwd, "pixel.png"),
        Buffer.from(
          "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=",
          "base64",
        ),
      );
      await writeFile(
        join(home, "config.toml"),
        `
model_provider = "fixture"
sandbox_mode = "read-only"
approval_policy = "on-request"
[model_providers.fixture]
name = "Fixture"
base_url = "http://127.0.0.1:${model.address().port}/v1"
wire_api = "responses"
request_max_retries = 0
stream_max_retries = 0
`,
        { mode: 0o600 },
      );
    },
  );
} finally {
  hold.resolve();
  finish.resolve();
  stop.resolve();
  model.close();
}
