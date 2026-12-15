import { localBrowser } from "./local-browser.mjs";
import { createServer } from "node:http";
import { readFile, writeFile, glob } from "node:fs/promises";
import { join } from "node:path";
import assert from "node:assert/strict";
const requests = [];
const model = createServer(async (req, res) => {
  if (req.url !== "/v1/responses") {
    res.writeHead(404).end();
    return;
  }
  let body = "";
  for await (const c of req) body += c;
  const n = requests.push(JSON.parse(body));
  const id = "resp_" + n;
  const item = {
    type: "message",
    role: "assistant",
    id: "msg_" + n,
    status: "completed",
    content: [{ type: "output_text", text: "Automation response " + n }],
  };
  res.writeHead(200, { "Content-Type": "text/event-stream" });
  for (const e of [
    { type: "response.created", response: { id } },
    { type: "response.output_item.done", output_index: 0, item },
    { type: "response.completed", response: { id, status: "completed" } },
  ])
    res.write("data: " + JSON.stringify(e) + "\n\n");
  res.end();
});
await new Promise((resolve) => model.listen(0, "127.0.0.1", resolve));
try {
  await localBrowser(
    async ({ page, cwd, l, click, restart, home }) => {
      const panel = l(".automations");
      const open = () => click("自动化与收件箱");
      const button = (name) =>
        panel.getByRole("button", { name, exact: true }).click();
      const create = async (name, repeat) => {
        await button("新建");
        await page.getByLabel("计划名称").fill(name);
        await page.getByLabel("自动化指令").fill("inspect " + name);
        if (repeat) {
          await page.getByLabel("重复间隔").selectOption("15");
          await page.getByLabel("首次运行").fill("2035-05-01T12:00");
        }
        await button("预览计划");
        await button("确认创建");
      };
      await open();
      await create("periodic", true);
      await button("暂停计划");
      await panel.getByText("periodic · 已暂停").waitFor();
      await restart();
      await open();
      await button("恢复计划");
      await button("确认恢复");
      await panel.getByText("periodic · 已安排").waitFor();
      await button("取消计划");
      await button("确认取消");
      await panel.getByText(/暂无计划/).waitFor();
      assert.equal(requests.length, 0);
      await create("one-shot", false);
      await panel.getByText("one-shot · 已完成").waitFor({ timeout: 20000 });
      assert.equal(requests.length, 1);
      assert(JSON.stringify(requests[0].input).includes("inspect one-shot"));
      assert(JSON.stringify(requests[0].input).includes(cwd));
      const entries = [];
      for await (const file of glob("sessions/**/*.jsonl", { cwd: home })) {
        const lines = (await readFile(join(home, file), "utf8"))
          .trim()
          .split("\n")
          .map(JSON.parse);
        entries.push(...lines.filter((e) => e.type === "turn_context"));
      }
      assert.equal(entries.length, 1);
      assert.equal(entries[0].payload.sandbox_policy.type, "read-only");
      await restart();
      await page.getByTitle("自动化与收件箱").getByText("1 未读").waitFor();
      await open();
      await panel.getByRole("button", { name: /收件箱/ }).click();
      await button("打开会话");
      await l(".scroll article")
        .filter({ hasText: "Automation response 1" })
        .first()
        .waitFor();
      await page.waitForTimeout(1400);
      assert.equal(requests.length, 1);
      const data = JSON.parse(
        await readFile(join(home, "webui/automations.json"), "utf8"),
      );
      assert(
        !data.value.jobs.length &&
          data.value.history.length === 1 &&
          data.value.history[0].read,
      );
      console.log(
        "Native scheduled read-only CLI: pause/restart/resume/cancel, one result, persisted unread and no restart replay OK",
      );
    },
    async ({ home }) =>
      writeFile(
        join(home, "config.toml"),
        `model_provider = "offline"
model = "m0-offline"
sandbox_mode = "workspace-write"
approval_policy = "on-request"
[model_providers.offline]
name = "Loopback"
base_url = "http://127.0.0.1:${model.address().port}/v1"
wire_api = "responses"
request_max_retries = 0
stream_max_retries = 0
`,
        { mode: 0o600 },
      ),
  );
} finally {
  model.close();
}
