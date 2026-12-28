import { checkLayout } from "./command-layout.mjs";
// Real isolated app-server; loopback model holds one turn and reports known usage.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createServer } from "node:http";
import { once } from "node:events";
import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import { localBrowser } from "./local-browser.mjs";

const hold = Promise.withResolvers();
let requests = 0;
const model = createServer(async (req, res) => {
  if (req.url !== "/v1/responses" || req.method !== "POST") {
    res.writeHead(404).end();
    return;
  }
  await Array.fromAsync(req);
  const n = ++requests;
  await hold.promise;
  const id = "session_status_" + n;
  res.writeHead(200, { "Content-Type": "text/event-stream" });
  for (const event of [
    { type: "response.created", response: { id } },
    {
      type: "response.output_item.done",
      output_index: 0,
      item: {
        type: "message",
        role: "assistant",
        id: "msg_" + n,
        status: "completed",
        content: [
          { type: "output_text", text: "session status fixture response" },
        ],
      },
    },
    {
      type: "response.completed",
      response: {
        id,
        status: "completed",
        usage: {
          input_tokens: 160,
          output_tokens: 40,
          total_tokens: 200,
          input_tokens_details: { cached_tokens: 24 },
          output_tokens_details: { reasoning_tokens: 0 },
        },
      },
    },
  ])
    res.write("data: " + JSON.stringify(event) + "\n\n");
  res.end();
});
model.listen(0, "127.0.0.1");
await once(model, "listening");
try {
  await localBrowser(
    async ({ page, cwd, l, restart }) => {
      const modal = page.getByRole("dialog", { name: "会话状态", exact: true });
      const box = page.getByLabel("消息", { exact: true });
      const button = (name) => modal.getByRole("button", { name, exact: true });
      const field = (key) =>
        modal
          .locator("dl > div")
          .filter({
            has: page.locator("dt").getByText(key, { exact: true }),
          })
          .locator("dd");
      async function command(name) {
        await box.fill("/" + name);
        await l("#slash-" + name).waitFor();
        await box.press("Enter");
      }
      async function status() {
        await command("status");
        await modal.waitFor();
      }
      await status();
      await modal
        .getByText("本次服务尚未观测到该会话的轮次", { exact: true })
        .waitFor();
      await button("配置").click();
      const draftData = await modal.locator("dl").innerText();
      assert.match(draftData, /workspace-write/);
      assert.doesNotMatch(draftData, /readOnly/);
      await page.keyboard.press("Escape");

      await command("plan");
      await command("permissions");
      await page.getByRole("button", { name: "仅限只读", exact: true }).click();
      // Wait for the draft-to-thread transition, not only the streaming SSE event.
      const sent = page.waitForResponse(r => r.url().endsWith("/api/v1/action") &&
        r.request().postDataJSON()?.op === "send");
      await box.fill("session status observation");
      await box.press("Enter");
      assert((await sent).ok());
      await l(".execution").waitFor();
      await status();
      await modal.getByText("当前轮次已观测配置", { exact: true }).waitFor();
      await button("配置").click();
      await modal.getByText("只读沙箱", { exact: true }).waitFor();
      await modal.getByText(":read-only", { exact: true }).waitFor();
      assert.match(await field("运行工作区根目录").innerText(), /\/project$/);
      assert.match(await field("指令文件").innerText(), /AGENTS\.md$/);
      assert.equal(await field("沙箱报告的网络访问").innerText(), "已停用");

      await button("会话").click();
      assert.equal(await field("目录").innerText(), cwd);
      assert.equal(await field("协作模式").innerText(), "Plan");
      assert.match(await field("会话 ID").innerText(), /^[a-f0-9-]{36}$/);
      assert.match(await field("轮次 ID").innerText(), /^[a-f0-9-]{36}$/);

      await button("概览").click();
      hold.resolve();
      await modal.getByText("上一轮已观测配置", { exact: true }).waitFor();
      assert.equal(await field("累计令牌").innerText(), "200");
      assert.equal(await field("累计输入").innerText(), "160");
      assert.equal(await field("累计输出").innerText(), "40");
      assert.equal(requests, 1);

      await page
        .context()
        .grantPermissions(["clipboard-read", "clipboard-write"]);
      const copied = async (name) => {
        await button(name).click();
        await button(name).getByText("已复制").waitFor();
        return page.evaluate(() => navigator.clipboard.readText());
      };
      assert.match(await copied("复制会话状态"), /累计令牌: 200/);
      await button("会话").click();
      for (const key of ["目录", "会话 ID", "轮次 ID"])
        assert.equal(await copied("复制" + key), await field(key).innerText());

      const refresh = button("重新读取");
      await Promise.all([
        page.waitForResponse((r) => r.url().endsWith("/api/v1/session-status")),
        page.waitForResponse((r) => r.url().endsWith("/api/v1/limits")),
        refresh.click(),
      ]);
      await modal.locator('[aria-busy="false"]:enabled').waitFor();
      assert.equal(await button("刷新额度").count(), 0);
      await button("概览").click();
      await checkLayout(page, modal, "status", ["概览", "配置", "会话"]);
      await page.route("**/api/v1/session-status", (route) => route.abort(), {
        times: 1,
      });
      await refresh.click();
      await modal.getByRole("alert").waitFor();
      await refresh.click();
      await modal.getByRole("alert").waitFor({ state: "hidden" });
      await button("打开设置").click();
      await page.getByRole("dialog", { name: "设置", exact: true }).waitFor();
      await page.keyboard.press("Escape");

      async function reopen() {
        await page.getByText("project", { exact: true }).first().click();
        await l(".thread")
          .getByText("session status observation", { exact: true })
          .click();
        await status();
      }
      await page.reload();
      await reopen();
      await modal.getByText("上一轮已观测配置", { exact: true }).waitFor();
      assert.equal(await field("累计令牌").innerText(), "200");
      await restart();
      await reopen();
      await modal
        .getByText("本次服务尚未观测到该会话的轮次", { exact: true })
        .waitFor();
      assert.equal(await field("累计令牌").count(), 0);
      assert.equal(requests, 1);
      console.log(
        "CLI status: real live/last-turn config and token usage, browser refresh, restart fallback and no model submissions OK",
      );
    },
    async ({ cwd, home, root }) => {
      execFileSync("git", ["init", "-q", cwd], {
        env: { PATH: process.env.PATH, HOME: root },
      });
      await writeFile(join(cwd, "AGENTS.md"), "# Fixture instructions\n");
      await writeFile(
        join(home, "config.toml"),
        `
model_provider = "fixture"
model = "m0-offline"
model_reasoning_effort = "low"
sandbox_mode = "workspace-write"
approval_policy = "on-request"
[projects.${JSON.stringify(cwd)}]
trust_level = "trusted"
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
  model.close();
}
