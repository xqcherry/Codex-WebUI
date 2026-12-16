// Real isolated BFF and Codex goal engine; only the Responses model is a fixture.
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { once } from "node:events";
import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import { localBrowser } from "./local-browser.mjs";

const first = Promise.withResolvers();
const seen = [];
const server = createServer(async (req, res) => {
  if (req.method !== "POST" || req.url !== "/v1/responses") {
    res.writeHead(404).end();
    return;
  }
  const payload = JSON.parse(
    await Array.fromAsync(req).then((chunks) =>
      Buffer.concat(chunks).toString(),
    ),
  );
  const n = seen.push(payload);
  if (n > 5) {
    res.writeHead(400).end("Unexpected fixture retry");
    return;
  }
  if (n === 1) await first.promise;
  const id = "goal_" + n;
  const update = payload.tools
    ?.find((t) => t.name === "goals")
    ?.tools?.find((t) => t.name === "update_goal");
  const item =
    n === 3 && update
      ? {
          type: "function_call",
          name: update.name,
          namespace: "goals",
          id,
          call_id: id,
          status: "completed",
          arguments: JSON.stringify({ status: "complete" }),
        }
      : {
          type: "message",
          role: "assistant",
          id,
          status: "completed",
          content: [{ type: "output_text", text: "goal-reply-" + n }],
        };
  res.writeHead(200, { "Content-Type": "text/event-stream" });
  for (const event of [
    { type: "response.created", response: { id } },
    { type: "response.output_item.done", output_index: 0, item },
    {
      type: "response.completed",
      response: {
        id,
        status: "completed",
        usage: {
          input_tokens: 12,
          output_tokens: 4,
          total_tokens: 16,
          input_tokens_details: { cached_tokens: 0 },
          output_tokens_details: { reasoning_tokens: 0 },
        },
      },
    },
  ])
    res.write("data: " + JSON.stringify(event) + "\n\n");
  res.end();
});
server.listen(0, "127.0.0.1");
await once(server, "listening");
try {
  await localBrowser(
    async ({ page, l, restart }) => {
      const input = page.getByLabel("消息", { exact: true });
      const command = async (value) => {
        await input.fill("/goal" + (value ? " " + value : ""));
        await input.press("Enter");
      };
      const badge = l("main > header + .goal-badge");
      const panel = l(".goal-dialog");
      const button = (name) => panel.getByRole("button", { name, exact: true });
      const editor = panel.getByLabel("目标内容", { exact: true });
      const writes = [];
      page.on("request", (request) => {
        if (request.url().endsWith("/api/v1/action")) {
          const { goal } = request.postDataJSON();
          if (goal) writes.push(goal);
        }
      });
      await command("校验原生目标");
      await badge.filter({ hasText: "目标进行中" }).waitFor();
      await l(".execution").waitFor();
      assert.equal(
        await page.getByText("/goal 校验原生目标", { exact: true }).count(),
        0,
      );
      await badge.click();
      await button("暂停目标").waitFor();
      assert.equal(await button("恢复目标").count(), 0);
      await page.keyboard.press("Escape");
      await command("pause");
      await badge.filter({ hasText: "目标已暂停" }).waitFor();
      first.resolve();
      await l(".execution").waitFor({ state: "hidden" });
      assert.equal(seen.length, 1);
      await command("edit");
      await page
        .getByLabel("目标内容", { exact: true })
        .fill("改为验证原生自动续跑");
      assert.equal(await panel.getByRole("spinbutton").count(), 0);
      await page.getByRole("button", { name: "保存目标", exact: true }).click();
      await badge.filter({ hasText: "改为验证原生自动续跑" }).waitFor();
      const openHistory = async () => {
        await page.getByText("project", { exact: true }).first().click();
        await l(".thread").first().click();
      };
      await restart();
      await openHistory();
      await badge.filter({ hasText: "目标已暂停" }).waitFor();
      await badge.click();
      await panel.getByText("改为验证原生自动续跑", { exact: true }).waitFor();
      const geometry = () =>
        panel.evaluate((dialog) =>
          [dialog, dialog.querySelector(".goal-actions")].map((el) =>
            el.getBoundingClientRect().toJSON(),
          ),
        );
      await panel.evaluate((el) =>
        Promise.all(el.getAnimations().map((a) => a.finished)),
      );
      const before = await geometry();
      await button("编辑目标").click();
      await editor.fill("测试长文本".repeat(800));
      assert.deepEqual(await geometry(), before);
      await button("取消").click();
      await panel.getByText("改为验证原生自动续跑", { exact: true }).waitFor();
      await button("清除目标").click();
      await button("确认清除目标").waitFor();
      assert.deepEqual(await geometry(), before);
      await button("取消").click();
      await button("恢复目标").waitFor();
      await page.keyboard.press("Escape");
      await command("resume");
      await badge
        .filter({ hasText: "目标已完成" })
        .waitFor({ timeout: 15000 })
        .catch((error) => {
          console.log(
            "Goal fixture requests:",
            seen.length,
            seen.at(-1)?.tools?.map((t) => t.name),
          );
          throw error;
        });
      await l(".execution").waitFor({ state: "hidden" });
      assert.equal(seen.length, 4);
      assert(
        seen[2].tools.some(
          (t) =>
            t.name === "goals" &&
            t.tools.some((nested) => nested.name === "update_goal"),
        ),
      );
      await badge.click();
      await panel.getByText(/运行时长/).waitFor();
      assert.equal(await button("恢复目标").count(), 0);
      await page.keyboard.press("Escape");
      await command("clear");
      await page
        .getByRole("button", { name: "确认清除目标", exact: true })
        .click();
      await badge.waitFor({ state: "hidden" });
      await page.reload();
      await openHistory();
      await command("");
      await editor.waitFor();
      await page.setViewportSize({ width: 320, height: 640 });
      const body = panel.locator(".goal-body");
      assert.equal(
        await body.evaluate((el) => el.scrollWidth === el.clientWidth),
        true,
      );
      assert.equal(await button("启动目标").isDisabled(), true);
      assert.equal(
        await editor.evaluate((el) => document.activeElement === el),
        true,
      );
      assert.deepEqual(writes, [
        { kind: "start", objective: "校验原生目标" },
        { kind: "pause" },
        { kind: "edit", objective: "改为验证原生自动续跑" },
        { kind: "resume" },
        { kind: "clear" },
      ]);
      console.log(
        "Native goal: slash create, pause, edit, stable layout, reload, resume, autonomous turns, complete and clear OK",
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
[features]
defer_goal_tools = false
[model_providers.fixture]
name = "Fixture"
base_url = "http://127.0.0.1:${server.address().port}/v1"
wire_api = "responses"
request_max_retries = 0
stream_max_retries = 0
`,
        { mode: 0o600 },
      );
    },
  );
} finally {
  first.resolve();
  server.close();
}
