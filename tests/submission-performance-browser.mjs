// Production UI, local synthetic BFF only. Repeat rejected writes with fixed latency.
import { chineseUI } from "./chinese-ui.mjs";
import Fastify from "fastify";
import assets from "@fastify/static";
import { resolve } from "node:path";
import { setTimeout as wait } from "node:timers/promises";
import { chromium, firefox } from "playwright";
import assert from "node:assert/strict";
const app = Fastify();
app.register(assets, {
  root: resolve(process.env.TEST_APP_ROOT || ".", "apps/web/dist"),
});
const cwd = "/demo",
  thread = { id: "one", cwd, name: "one", updatedAt: "2026-01-01" };
const api = {
  session: { page: "test", factor: "test" },
  status: {
    profile: { username: "test" },
    temporarySide: true,
    planApproval: true,
    forkAtTurn: true,
  },
  preferences: { theme: "system", left: 264, right: 400 },
  projects: [{ cwd, available: true }],
  list: { items: [thread] },
  models: [],
  account: {},
  "session-status": { defaults: {}, archived: false },
  "approved-plan": {
    expected: "v1",
    suggestedTitle: "bench",
    markdown: "## Plan\n" + "1. A sample instruction.\n".repeat(50),
  },
};
let turns = [],
  side = [];
app.post("/api/v1/:name", async (req, res) => {
  const { name } = req.params;
  if (name === "events") {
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
            state: {
              online: true,
              generation: 1,
              temporarySide: true,
              planApproval: true,
              forkAtTurn: true,
            },
            requests: [],
            runs: [],
          },
        }) +
        "\n\n",
    );
    return;
  }
  if (name === "history") return { thread, turns, nextCursor: null };
  if (name === "side") {
    if (req.body.op === "send") {
      await wait(150);
      side = [
        ...side.slice(-14),
        {
          text: req.body.text,
          key: req.body.key,
          attachments: [],
          answer: "**Answer** " + req.body.text,
          status: "completed",
        },
      ];
    }
    return { turns: side, busy: false, canStop: false };
  }
  if (name === "action") {
    await wait(150);
    return res.code(409).send({ error: "bench reject" });
  }
  return api[name] ?? {};
});
const english = process.env.TEST_LOCALE === "en";
const browser = await (
  process.env.TEST_BROWSER === "firefox" ? firefox : chromium
).launch();
// Use the same machine and browser to compare builds. Synthetic responses
// deliberately arrive after the local feedback target. Never hit a live model.
const n = Number(process.env.SAMPLES || 30);
assert(Number.isInteger(n) && n >= 30);
const limits = {
  input: 50,
  sideInput: 50,
  send: 100,
  open: 100,
  question: 100,
  plan: 100,
};
const failures = [];
const origin = await app.listen({ host: "127.0.0.1", port: 0 });
try {
  for (const [scenario, count, width, height] of [
    ["desktop", 1, 1280, 800],
    ["long", 120, 1280, 800],
    ["mobile", 120, 390, 844],
  ]) {
    const page = await browser.newPage();
    const errors = [];
    page.on("pageerror", (e) => errors.push(e.message));
    const l = (s) => page.locator(s);
    page.setDefaultTimeout(4500);
    turns = Array.from({ length: count }, (_, i) => ({
      id: "turn-" + i,
      status: "completed",
      items: [
        {
          type: "userMessage",
          id: "q" + i,
          content: [{ type: "text", text: "message " + i }],
        },
        {
          type: "agentMessage",
          id: "a" + i,
          text:
            "### Result " +
            i +
            "\n\n" +
            "Description with **formatting** and `code`. ".repeat(5),
        },
      ],
    }));
    turns.at(-1).items.push({ type: "plan", id: "plan1", text: "## Ready" });
    side = Array.from({ length: 14 }, (_, i) => ({
      text: "previous " + i,
      key: "old" + i,
      attachments: [],
      answer: "**Answer** " + i,
      status: "completed",
    }));
    try {
      if (!english) await chineseUI(page);
      await page.goto(origin);
      await l("form input").fill("test");
      await l("form button").click();
      await l(".folder button[aria-expanded]").first().click();
      await l("nav .thread").first().click();
      const implement = page.getByRole("button", {
        name: english ? "Implement in a new conversation" : "在新会话实施计划",
        exact: true,
      });
      await implement.waitFor();
      await page.setViewportSize({ width, height });
      const input = page.getByLabel(english ? "Message" : "消息", {
          exact: true,
        }),
        box = page.getByLabel(english ? "Side message" : "旁问消息", {
          exact: true,
        });
      const modal = l("dialog[open]"),
        action = modal.getByRole("button", {
          name: english ? "Confirm and start implementation" : "确认并开始实施",
          exact: true,
        });
      async function measure(el, event, selector, match, fire) {
        await el.evaluate(
          (node, { event, selector, match }) => {
            window.measured = new Promise((resolve) => {
              node.addEventListener(
                event,
                () => {
                  const start = performance.now();
                  requestAnimationFrame(function frame() {
                    const target = [
                      ...document.querySelectorAll(selector),
                    ].find(
                      (x) =>
                        !match || (x.value || x.textContent).includes(match),
                    );
                    const r = target?.getBoundingClientRect();
                    if (
                      r?.width &&
                      r.height &&
                      r.top < innerHeight &&
                      r.bottom > 0
                    )
                      return resolve(performance.now() - start);
                    if (performance.now() - start > 2500) return resolve(-1);
                    requestAnimationFrame(frame);
                  });
                },
                { capture: true, once: true },
              );
            });
          },
          { event, selector, match },
        );
        await fire();
        const ms = await page.evaluate(() =>
          Promise.race([
            window.measured,
            new Promise((resolve) => setTimeout(() => resolve(-1), 3000)),
          ]),
        );
        assert(ms >= 0, "missing " + selector + " " + match);
        return Math.round(ms * 10) / 10;
      }
      const enter = (el, selector, match) =>
        measure(el, "keydown", selector, match, () => el.press("Enter"));
      const samples = [];
      for (let i = 0; i < n; i++) {
        const sample = { scenario, i };

        await input.fill("");

        sample.input = await measure(
          input,
          "input",
          ".editor textarea",
          "x",
          () => input.press("x"),
        );

        await input.fill("bench send " + i);
        sample.send = await enter(
          input,
          ".scroll .outgoing .user",
          "bench send " + i,
        );
        await l(".outgoing").waitFor({ state: "detached" });
        await input.fill("/side");
        sample.open = await enter(input, "dialog.side-dialog[open]");
        await box.waitFor();
        await page.keyboard.press("Escape");
        await modal.waitFor({ state: "hidden" });
        const text = "inline-" + i + "-end";
        await input.fill("/side " + text);
        sample.question = await enter(input, ".side-history .user", text);
        await modal.getByText("Answer " + text, { exact: true }).waitFor();

        sample.sideInput = await measure(
          box,
          "input",
          ".side-panel textarea",
          "y",
          () => box.press("y"),
        );

        await box.fill("");
        await page.keyboard.press("Escape");
        await modal.waitFor({ state: "hidden" });
        await implement.click();
        await action.waitFor();
        sample.plan = await measure(
          action,
          "click",
          ".plan-approval [aria-busy=true]",
          "",
          () => action.click(),
        );
        await modal.locator('[role="alert"]').waitFor();
        await page.keyboard.press("Escape");
        await modal.waitFor({ state: "hidden" });
        samples.push(sample);
      }
      assert.deepEqual(errors, []);
      const p95 = {};
      for (const [metric, budget] of Object.entries(limits)) {
        const sorted = samples.map((s) => s[metric]).sort((a, b) => a - b);
        p95[metric] = sorted[Math.ceil(n * 0.95) - 1];
        if (p95[metric] > budget)
          failures.push({ scenario, metric, budget, p95: p95[metric] });
      }
      console.log(JSON.stringify({ scenario, n, p95, samples }));
    } catch (e) {
      console.error(
        scenario,
        errors,
        (await l("body").innerText()).slice(-280),
      );
      throw e;
    } finally {
      await page.close();
    }
  }
} finally {
  await browser.close();
  await app.close();
}

assert.deepEqual(
  failures,
  [],
  "P95 interaction budgets exceeded: " + JSON.stringify(failures),
);
