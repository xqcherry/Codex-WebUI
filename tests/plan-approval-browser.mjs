import { checkTasks } from "./markdown-layout-browser.mjs";
// The fixture emits plans, but only the real CLI persists and transfers them.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createServer } from "node:http";
import { once } from "node:events";
import { glob, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { codexLauncher } from "../apps/bff/compat.mts";
import { threadByTitle, localBrowser } from "./local-browser.mjs";

let selected;
const requests = [];
const model = createServer(async (req, res) => {
  if (req.method !== "POST" || req.url !== "/v1/responses") {
    res.writeHead(404).end();
    return;
  }
  const n = requests.push(
    JSON.parse(Buffer.concat(await Array.fromAsync(req)).toString()),
  );
  const id = "approved_plan_" + n;
  const text =
    n < 3
      ? "<proposed_plan>\n# " +
        (n === 1 ? "obsolete plan marker" : "approved plan marker") +
        "\n\n| Item | Count | Price | Total |\n|:---|:---:|---:|---:|\n| Sample | 2 | 3 | 6 |\n\n- [ ] Read the test fixture and check the layout on narrow screens.\n- [x] Ready\n</proposed_plan>"
      : "fresh implementation result";
  res.writeHead(200, { "Content-Type": "text/event-stream" });
  for (const e of [
    { type: "response.created", response: { id } },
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
    res.write("data: " + JSON.stringify(e) + "\n\n");
  res.end();
});
model.listen(0, "127.0.0.1");
await once(model, "listening");
try {
  await localBrowser(
    async ({ page, home, cwd, l, restart, link }) => {
      const box = page.getByLabel("消息", { exact: true });
      const preview = page.getByRole("dialog", {
        name: "实施已批准的计划",
        exact: true,
      });
      const card = (marker) => l(".proposed-plan").filter({ hasText: marker });
      const implement = page.getByRole("button", {
        name: "在新会话实施计划",
        exact: true,
      });
      async function checkActions(marker) {
        const actions = card(marker).locator(".plan-actions");
        const button = actions.getByRole("button", {
          name: "在新会话实施计划",
        });
        await button.waitFor();
        await checkTasks(card(marker));
        const layout = await card(marker).evaluate((plan) => {
          const table = plan.querySelector("table");
          const wrap = table.parentElement;
          const task = plan.querySelector(".task-list-item");
          const box = task.querySelector("input");
          return {
            full: table.offsetWidth >= wrap.clientWidth - 1,
            overflow: wrap.scrollWidth > wrap.clientWidth,
            contained: plan.scrollWidth <= plan.clientWidth + 1,
            align: [...table.rows[0].cells].map(
              (c) => getComputedStyle(c).textAlign,
            ),
            marker: getComputedStyle(task).listStyleType,
            size: box.offsetWidth >= 12 && box.offsetWidth <= 20,
            disabled: box.disabled,
            aligned:
              Math.abs(
                box.offsetTop +
                  box.offsetHeight / 2 -
                  parseFloat(getComputedStyle(task).lineHeight) / 2,
              ) < 2,
          };
        });
        assert.deepEqual(layout, {
          full: true,
          overflow: page.viewportSize().width === 320,
          contained: true,
          align: ["left", "center", "right", "right"],
          marker: "none",
          size: true,
          disabled: true,
          aligned: true,
        });
        assert.equal(await implement.count(), 1);
        assert.equal(await button.innerText(), "实施计划");
        assert.equal(
          await actions.locator(".copy-label").isVisible(),
          page.viewportSize().width > 320,
        );
        const copy = actions.getByRole("button", { name: "复制计划" });
        const left = await copy.boundingBox();
        const right = await button.boundingBox();
        assert(left && right);
        assert(left.x + left.width <= right.x);
        assert(
          Math.abs(left.y + left.height / 2 - right.y - right.height / 2) < 2,
        );
        assert(right.x + right.width <= page.viewportSize().width);
      }
      const confirm = () =>
        preview
          .getByRole("button", { name: "确认并开始实施", exact: true })
          .dblclick();
      async function plan(text, result) {
        await box.fill("/plan " + text);
        await box.press("Enter");
        await l(".scroll").getByText(result, { exact: true }).waitFor();
        await l(".execution").waitFor({ state: "hidden" });
      }
      await plan("parent conversation marker", "obsolete plan marker");
      await page.route(
        "**/approved-plan",
        (route) => route.fulfill({ status: 500, json: { error: "preview failed" } }),
        { times: 1 },
      );
      const oldReply = page.waitForResponse(
        (r) => r.ok() && r.url().endsWith("/approved-plan"),
      );
      await checkActions("obsolete plan marker");
      await implement.click();
      await preview.locator('[data-issue="connection.unavailable"]').waitFor();
      assert.equal(await preview.getByText("确认并开始实施").count(), 0);
      assert.equal(await preview.getByText("preview failed").count(), 0);
      const old = await oldReply;
      const { threadId } = old.request().postDataJSON();
      const obsolete = (await old.json()).expected;
      await preview
        .getByText("obsolete plan marker", { exact: true })
        .waitFor();
      assert.equal(requests.length, 1);
      await page.keyboard.press("Escape");
      await plan("revise the original plan", "approved plan marker");
      assert.equal(requests.length, 2);

      const headers = await old.request().allHeaders();
      const api = (path, data) =>
        page.request.post(new URL("/api/v1/" + path, old.url()).href, {
          headers: Object.fromEntries(
            [
              "origin",
              "sec-fetch-site",
              "x-webui",
              "content-type",
              "x-page",
              "x-device",
            ].map((key) => [key, headers[key]]),
          ),
          data,
        });
      const submit = (expected, settings = {}) =>
        api("action", {
          key: crypto.randomUUID(),
          op: "implementPlan",
          cwd,
          approvedPlan: { threadId, expected },
          ...settings,
        });
      const denied = await submit(obsolete);
      assert.equal(denied.status(), 409);
      assert.match((await denied.json()).error, /计划已变化/);
      assert.equal(requests.length, 2);

      await box.fill(`/model ${selected} --reasoning=xhigh --speed=fast`);
      await box.press("Enter");
      const fast = l('.editor [data-fast="true"]');
      await fast.waitFor();
      const button = (name) => page.getByRole("button", { name, exact: true });
      const modes = button("权限");
      await modes.click();
      await button("自动判断审批").click();
      assert.equal(await button("Plan 模式").getAttribute("aria-pressed"), "true");
      assert.match(await modes.innerText(), /自动判断审批/);
      await box.fill("keep original conversation draft");
      await checkActions("approved plan marker");
      const previous = card("obsolete plan marker");
      assert.equal(
        await previous.getByRole("button", { name: "复制计划" }).count(),
        1,
      );
      await page.evaluate(() => {
        Object.defineProperty(navigator, "clipboard", {
          value: { writeText: async (text) => (window.copiedPlan = text) },
        });
      });
      await previous.getByRole("button", { name: "复制计划" }).click();
      const copied = await page.evaluate(() => window.copiedPlan);
      assert.match(copied, /obsolete plan marker/);
      assert.doesNotMatch(copied, /approved plan marker|实施计划/);
      const currentReply = page.waitForResponse(
        (r) => r.ok() && r.url().endsWith("/approved-plan"),
      );
      await implement.click();
      await preview
        .getByText("approved plan marker", { exact: true })
        .waitFor();
      assert.equal(
        await preview
          .getByText("obsolete plan marker", { exact: true })
          .count(),
        0,
      );
      assert.equal(await preview.locator(".plan-path code").innerText(), cwd);
      assert.equal(await preview.locator(".plan-path svg").count(), 1);
      assert.equal(await preview.getByText("重新读取").count(), 0);
      const footer = preview.locator(".sticky-actions");
      assert.equal(
        await footer.locator("small").innerText(),
        "将在新会话中实施，保留原对话和草稿",
      );
      await checkTasks(preview.locator("article"));
      const { expected, suggestedTitle } = await (await currentReply).json();
      assert.equal(suggestedTitle, "approved plan marker");
      const field = preview.getByLabel("新会话名称");
      assert.equal(await field.inputValue(), suggestedTitle);
      assert.equal(await field.evaluate(el => document.activeElement === el), false);
      const title = process.env.TEST_BROWSER === "firefox" ? suggestedTitle : "移动端布局优化";
      await field.fill(title === suggestedTitle ? "" : title);
      const invalid = await submit(expected, {
        model: "missing-plan-model",
      });
      assert.match((await invalid.json()).error, /未提供所选模型/);
      const typedTitle = await field.inputValue();
      const previewBody = preview.locator(".plan-preview");
      await previewBody.evaluate((node) => { window.originalPreview = node; });
      await page.route("**/api/v1/action", (route) => route.fulfill({
        status: 409, json: {error:"plan submission refused"},
      }), {times:1});
      await preview.getByRole("button", {name:"确认并开始实施"}).click();
      await preview.locator('[data-issue="operation.conflict"]').waitFor();
      await preview.getByTitle("关闭提示").click();
      assert.equal(await field.inputValue(), typedTitle);
      assert(await previewBody.evaluate((node) => node === window.originalPreview));
      assert.equal(requests.length, 2);
      // Exercise both normal delivery and manual receipt recovery in the browser matrix.
      const recover = process.env.TEST_BROWSER === "firefox";
      if (recover)
        await page.route(
          "**/api/v1/receipt",
          (route) =>
            route.fulfill({
              status: 503,
              headers: { "Retry-After": "0" },
              json: {},
            }),
          { times: 4 },
        );
      const accepted = page.waitForResponse(
        (r) =>
          r.ok() &&
          r.url().endsWith("/api/v1/action") &&
          r.request().postDataJSON()?.op === "implementPlan",
      );
      const gate = Promise.withResolvers();
      await page.route(
        "**/api/v1/action",
        async (route) => {
          await gate.promise;
          if (recover) {
            const response = await route.fetch();
            await route.fulfill({ response, body: "{" });
          } else await route.continue();
        },
        { times: 1 },
      );
      const top = await previewBody.evaluate((node) => {
        node.scrollTop = node.scrollHeight;
        return node.scrollTop;
      });
      const bounds = await previewBody.boundingBox();
      await confirm();
      try {
        const progress = preview.getByRole("button", {name:"正在实施…"});
        await progress.waitFor();
        assert(await progress.isDisabled());
        assert(await field.isDisabled());
        assert.equal(await field.inputValue(), typedTitle);
        assert(await previewBody.evaluate((node) => node === window.originalPreview));
        assert.equal(await previewBody.evaluate(node => node.scrollTop), top);
        assert.deepEqual(await previewBody.boundingBox(), bounds);
        assert.equal(await preview.locator(".outgoing").count(), 0);
        assert.equal(await preview.getByRole("button",{name:"复制消息"}).count(),0);
        console.log("Plan rejection and pending state kept preview, title, geometry and scroll position");
        assert.equal(await l(".scroll .outgoing").count(), 0);
      } finally {
        gate.resolve();
      }
      const response = await accepted;
      let result = response;
      if (recover) {
        await button("核对计划实施回执").waitFor();
        if (await preview.isVisible()) await page.keyboard.press("Escape");
        const receipt = page.waitForResponse(
          (r) => r.ok() && r.url().endsWith("/api/v1/receipt"),
        );
        await button("核对计划实施回执").click();
        result = await receipt;
      }
      const out = await result.json();
      const sent = response.request().postDataJSON();
      assert.equal(sent.model, selected);
      assert.equal(sent.effort, "xhigh");
      assert.equal(sent.serviceTier, "priority");
      assert.deepEqual(sent.permission, { kind: "auto" });
      assert.equal(sent.threadId, undefined);
      assert.equal(sent.text, undefined);
      assert.equal(sent.approvedPlan.threadId, threadId);
      assert(out.threadId && out.threadId !== threadId && !out.failure);
      await l(".scroll")
        .getByText("fresh implementation result", { exact: true })
        .waitFor();
      await l(".execution").waitFor({ state: "hidden" });
      assert.equal(sent.approvedPlan.title, title);
      const heading = l("header strong").filter({ hasText: title });
      await heading.getByRole("img", { name: "实施会话" }).waitFor();
      await l(".thread.active").getByRole("img", { name: "实施会话" }).waitFor();
      const planIcon = l(".thread").getByRole("img", { name: "计划会话" });
      await planIcon.hover();
      assert.equal(await planIcon.getAttribute("title"), null);
      const tip = page.getByRole("tooltip");
      await tip.waitFor();
      assert.equal(await tip.textContent(), "parent conversation marker");
      await page.mouse.move(0, 0);
      assert.equal(requests.length, 3);
      await fast.waitFor();
      assert.match(await modes.innerText(), /自动判断审批/);
      assert.equal(requests[2].model, selected);
      assert.equal(requests[2].reasoning.effort, "xhigh");
      assert.equal(requests[2].service_tier, "priority");
      const implementation = JSON.stringify(requests[2].input);
      assert.match(implementation, /approved plan marker/);
      assert.doesNotMatch(
        implementation,
        /obsolete plan marker|parent conversation marker|revise the original plan/,
      );
      assert.doesNotMatch(implementation, /keep original conversation draft/);
      assert.match(implementation, /Implement the plan\./);

      async function firstTurn(id) {
        for (let attempt = 0; attempt < 100; attempt++) {
          for await (const file of glob("sessions/**/*.jsonl", { cwd: home })) {
            if (!file.endsWith(id + ".jsonl")) continue;
            const rows = (await readFile(join(home, file), "utf8"))
              .split("\n")
              .slice(0, -1)
              .map(JSON.parse);
            if (!rows.some((r) => r.payload?.type === "task_complete"))
              continue;
            const turns = rows.filter(
              (r) => r.type === "turn_context" && r.payload.root_turn_id,
            );
            assert.equal(turns.length, 1);
            return turns[0].payload;
          }
          await new Promise((resolve) => setTimeout(resolve, 50));
        }
        assert.fail("Missing completed turn for " + id);
      }
      const turn = await firstTurn(out.threadId);
      assert.equal(turn.approvals_reviewer, "auto_review");
      assert.equal(turn.collaboration_mode?.mode ?? "default", "default");
      assert.match(JSON.stringify(requests[1].input), /Plan Mode/i);
      assert.doesNotMatch(implementation, /Plan Mode/i);
      assert.equal(await button("Plan 模式").getAttribute("aria-pressed"), "false");
      const next = page.waitForResponse(
        (r) =>
          r.ok() &&
          r.url().endsWith("/api/v1/action") &&
          r.request().postDataJSON()?.op === "send",
      );
      await box.fill("follow up");
      await box.press("Enter");
      const follow = (await next).request().postDataJSON();
      assert.equal(follow.threadId, out.threadId);
      assert.equal(follow.mode, "default");
      for (const key of ["model", "effort", "serviceTier", "permission"])
        assert.deepEqual(follow[key], sent[key]);
      await l(".scroll")
        .getByText("fresh implementation result", { exact: true })
        .nth(1)
        .waitFor();
      await l(".execution").waitFor({ state: "hidden" });
      await threadByTitle(page.locator("aside nav"), "parent conversation marker")
        .click();
      assert.equal(await box.inputValue(), "keep original conversation draft");
      await fast.waitFor();
      assert.equal(await button("Plan 模式").getAttribute("aria-pressed"), "true");
      assert.match(await modes.innerText(), /自动判断审批/);
      await page.setViewportSize({ width: 320, height: 740 });
      await page.emulateMedia({ colorScheme: "dark" });
      const sourceIcon = l("header strong .plan-role");
      await sourceIcon.waitFor();
      assert.equal(await sourceIcon.getAttribute("title"), "计划会话");
      assert.equal((await sourceIcon.locator("svg").boundingBox()).width, 14);
      const titleBox = await l("header strong").boundingBox();
      const menuBox = await page.getByTitle("对话操作", { exact: true }).boundingBox();
      assert(titleBox.width >= 40 && titleBox.x + titleBox.width <= menuBox.x);
      await checkActions("approved plan marker");
      await implement.click();
      await preview.locator(".sticky-actions").waitFor();
      for (const width of [320, 390]) {
        await page.setViewportSize({ width, height: 360 });
        const body = preview.locator(".plan-preview");
        await footer.locator("button").click({ trial: true });
        const before = await footer.boundingBox();
        await body.evaluate((el) => (el.scrollTop = el.scrollHeight));
        assert(await body.evaluate((el) => el.scrollTop > 0));
        assert.deepEqual(await footer.boundingBox(), before);
        assert(
          await footer.locator("small").evaluate((note) =>
            getComputedStyle(note).whiteSpace === "normal" &&
            note.scrollWidth <= note.clientWidth
          ),
        );
        assert(before.y + before.height <= 360);
        assert(await preview.evaluate((el) => el.scrollWidth <= el.clientWidth));
        const start = await footer.locator("button").boundingBox();
        assert(Math.abs(start.width - before.width) < 1);
      }
      await page.keyboard.press("Escape");
      assert.equal(requests.length, 4);
      for (const [permission, policy] of [
        [undefined, "on-request"],
        [{ kind: "ask" }, "on-request"],
        [
          {
            kind: "command",
            confirmed: true,
            settings: {
              profile: ":read-only",
              policy: "never",
              reviewer: "user",
            },
          },
          "never",
        ],
      ]) {
        const reply = await submit(expected, { permission });
        const data = await reply.json();
        assert(
          reply.ok() && data.threadId && !data.failure,
          JSON.stringify(data),
        );
        const context = await firstTurn(data.threadId);
        assert.equal(context.approval_policy, policy);
        assert.equal(context.model, "m0-offline");
        assert.equal(
          context.sandbox_policy.type,
          permission?.kind === "ask" ? "workspace-write" : "read-only",
        );
      }
      const links = JSON.parse(await readFile(join(home, "webui", "plan-links.json"), "utf8"));
      assert.equal(Object.keys(links.value.implementations).length, 4);
      for (const entry of Object.values(links.value.implementations))
        assert.deepEqual(entry, { sourceThreadId: threadId });
      const renamed = "独立重命名";
      for (const op of ["rename", "archive", "unarchive"]) {
        const result = await api("action", {
          op, key: crypto.randomUUID(), threadId: out.threadId,
          ...(op === "rename" ? { text: renamed } : {}),
        });
        assert(result.ok(), await result.text());
        const replay = await api("receipt", { key: sent.key });
        assert.deepEqual(await replay.json(), out);
        const list = await api("list", { archived: op === "archive" });
        const row = (await list.json()).items.find(row => row.id === out.threadId);
        assert.equal(row?.planRole, "implementation");
        assert.equal(row.name, renamed);
      }
      await page.setViewportSize({ width: 1280, height: 800 });
      await restart();
      await box.fill("/resume " + renamed);
      await box.press("Enter");
      await l(".finderThread").filter({ hasText: renamed }).getByRole("img", { name: "实施会话" }).click();
      await l("header strong").filter({ hasText: renamed }).getByRole("img", { name: "实施会话" }).waitFor();
      const fresh = await page.context().browser().newPage();
      try {
        fresh.setDefaultTimeout(9000);
        await fresh.goto(link());
        await fresh.locator('.folder button[aria-expanded="false"]').first().click();
        await fresh.locator(".thread").filter({ hasText: renamed })
          .getByRole("img", { name: "Implementation conversation" }).waitFor();
        await fresh.getByRole("img", { name: "Planning conversation" }).waitFor();
      } finally {
        await fresh.close();
      }
      console.log(
        "CLI approved plan: stale preview rejected, model, effort, tier, permissions, default mode and source draft preserved OK",
      );
    },
    async ({ home, root }) => {
      const catalog = JSON.parse(
        execFileSync(await codexLauncher(), ["debug", "models", "--bundled"], {
          env: { PATH: process.env.PATH, HOME: root, CODEX_HOME: home },
          encoding: "utf8",
        }),
      );
      selected = catalog.models.find(
        (m) =>
          m.visibility === "list" &&
          m.service_tiers?.some((t) => t.id === "priority") &&
          m.supported_reasoning_levels.some((r) => r.effort === "xhigh"),
      ).slug;
      await writeFile(
        join(home, "config.toml"),
        `
model_provider = "fixture"
model = "m0-offline"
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
  model.close();
}
