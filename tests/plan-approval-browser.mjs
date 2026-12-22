// The fixture emits plans, but only the real CLI persists and transfers them.
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { once } from "node:events";
import { glob, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { localBrowser } from "./local-browser.mjs";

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
    async ({ page, home, cwd, l }) => {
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
          .click();
      async function plan(text, result) {
        await box.fill("/plan " + text);
        await box.press("Enter");
        await l(".scroll").getByText(result, { exact: true }).waitFor();
        await l(".execution").waitFor({ state: "hidden" });
      }
      await plan("parent conversation marker", "obsolete plan marker");
      const oldReply = page.waitForResponse(
        (r) => r.ok() && r.url().endsWith("/approved-plan"),
      );
      await checkActions("obsolete plan marker");
      await implement.click();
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
      const denied = await page.request.post(
        new URL("/api/v1/action", old.url()).href,
        {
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
          data: {
            key: crypto.randomUUID(),
            op: "implementPlan",
            cwd,
            approvedPlan: { threadId, expected: obsolete },
          },
        },
      );
      assert.equal(denied.status(), 409);
      assert.match((await denied.json()).error, /计划已变化/);
      assert.equal(requests.length, 2);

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
          await route.continue();
        },
        { times: 1 },
      );
      await confirm();
      try {
        await preview.locator(".outgoing").getByText("发送中…").waitFor();
        assert.equal(await l(".scroll .outgoing").count(), 0);
      } finally {
        gate.resolve();
      }
      const response = await accepted;
      const out = await response.json();
      const sent = response.request().postDataJSON();
      assert.equal(sent.threadId, undefined);
      assert.equal(sent.text, undefined);
      assert.equal(sent.approvedPlan.threadId, threadId);
      assert(out.threadId && out.threadId !== threadId && !out.failure);
      await l(".scroll")
        .getByText("fresh implementation result", { exact: true })
        .waitFor();
      await l(".execution").waitFor({ state: "hidden" });
      assert.equal(requests.length, 3);
      const implementation = JSON.stringify(requests[2].input);
      assert.match(implementation, /approved plan marker/);
      assert.doesNotMatch(
        implementation,
        /obsolete plan marker|parent conversation marker|revise the original plan/,
      );
      assert.doesNotMatch(implementation, /keep original conversation draft/);
      assert.match(implementation, /Implement the plan\./);

      let turnContexts;
      for await (const file of glob("sessions/**/*.jsonl", { cwd: home })) {
        if (!file.endsWith(out.threadId + ".jsonl")) continue;
        const rows = (await readFile(join(home, file), "utf8"))
          .trim()
          .split("\n")
          .map(JSON.parse);
        turnContexts = rows
          .filter((r) => r.type === "turn_context" && r.payload.root_turn_id)
          .map((r) => r.payload.collaboration_mode?.mode ?? "default");
      }
      assert.deepEqual(turnContexts, ["default"]);
      assert.match(JSON.stringify(requests[1].input), /Plan Mode/i);
      assert.doesNotMatch(implementation, /Plan Mode/i);
      await page
        .getByTitle("parent conversation marker", { exact: true })
        .click();
      assert.equal(await box.inputValue(), "keep original conversation draft");
      await page.setViewportSize({ width: 320, height: 740 });
      await page.emulateMedia({ colorScheme: "dark" });
      await checkActions("approved plan marker");
      await implement.click();
      await preview.waitFor();
      await page.keyboard.press("Escape");
      assert.equal(requests.length, 3);
      console.log(
        "CLI approved plan: stale preview rejected, native fresh-context implementation, default mode and source draft preserved OK",
      );
    },
    async ({ home }) => {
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
