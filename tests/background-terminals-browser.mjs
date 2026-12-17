// Real CLI creates the processes; the loopback model only supplies fixture tool calls.
import assert from "node:assert/strict";
import { once } from "node:events";
import { createServer } from "node:http";
import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import { localBrowser } from "./local-browser.mjs";

let request = 0;
const groups = ["first", "second"];
const launched = new Set();
const server = createServer(async (req, res) => {
  if (req.url !== "/v1/responses" || req.method !== "POST") {
    res.writeHead(404).end();
    return;
  }
  const payload = JSON.parse(
    Buffer.concat(await Array.fromAsync(req)).toString(),
  );
  const n = ++request,
    id = "background_" + n;
  const group = groups.find(
    (g) =>
      JSON.stringify(payload.input).includes("start background " + g) &&
      !launched.has(g),
  );
  if (group) launched.add(group);
  const items = group
    ? ["one", "two"].map((item) => ({
        type: "function_call",
        name: "exec_command",
        id: "fc_" + group + item,
        call_id: group + item,
        status: "completed",
        arguments: JSON.stringify({
          cmd: "printf '%s\\n' " + group + "-" + item + "; sleep 45",
          yield_time_ms: 150,
          max_output_tokens: 256,
        }),
      }))
    : [
        {
          type: "message",
          role: "assistant",
          id: "msg_" + n,
          status: "completed",
          content: [{ type: "output_text", text: "background-turn-finished" }],
        },
      ];
  res.writeHead(200, { "Content-Type": "text/event-stream" });
  for (const event of [
    { type: "response.created", response: { id } },
    ...items.map((item, output_index) => ({
      type: "response.output_item.done",
      item,
      output_index,
    })),
    { type: "response.completed", response: { id, status: "completed" } },
  ])
    res.write("data: " + JSON.stringify(event) + "\n\n");
  res.end();
});
server.listen(0, "127.0.0.1");
await once(server, "listening");
try {
  await localBrowser(
    async ({ page, l }) => {
      const input = page.getByLabel("消息", { exact: true });
      const panel = page.getByRole("dialog", { name: "后台终端", exact: true });
      const terminals = panel.locator(".background-terminal-row");
      const waitRow = (text) => terminals.filter({ hasText: text }).waitFor();
      async function launch(group) {
        await input.fill("start background " + group);
        await input.press("Enter");
        await l(".scroll article")
          .getByText("background-turn-finished", { exact: true })
          .waitFor({ timeout: 12000 });
        await l(".execution").waitFor({ state: "hidden" });
      }
      async function command(name) {
        await input.fill("/" + name);
        await l("#slash-" + name).waitFor();
        await input.press("Enter");
        await panel.waitFor();
      }
      function nativeResponse(op) {
        return page.waitForResponse(
          (res) =>
            res.url().endsWith("/api/v1/background-terminals") &&
            res.request().postDataJSON()?.op === op,
        );
      }
      async function rejectInvalid(observed, body) {
        const headers = await observed.request().allHeaders();
        const response = await page.request.post(observed.url(), {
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
          data: body,
        });
        assert.equal(response.status(), 409);
        assert.match((await response.json()).error, /清单已变化/);
      }
      await launch("first");
      const firstListReply = nativeResponse("list");
      await command("ps");
      const firstList = await firstListReply;
      const beforeStop = await firstList.json();
      const firstScope = firstList.request().postDataJSON();
      await waitRow("first-one");
      await waitRow("first-two");
      assert.equal(await terminals.count(), 2);
      const first = terminals.filter({ hasText: "first-one" });
      await first
        .getByRole("button", { name: "结束此后台终端", exact: true })
        .click();
      await panel.getByRole("button", { name: "取消", exact: true }).click();
      await waitRow("first-one");
      await first
        .getByRole("button", { name: "结束此后台终端", exact: true })
        .click();
      const oneReply = nativeResponse("terminate");
      await panel
        .getByRole("button", { name: "确认结束", exact: true })
        .click();
      const afterStop = await (await oneReply).json();
      await waitRow("first-two");
      assert.equal(await terminals.count(), 1);
      await page.keyboard.press("Escape");

      await page.keyboard.press("Control+Shift+o");
      await launch("second");
      const secondListReply = nativeResponse("list");
      await command("stop");
      const secondList = await secondListReply;
      const other = (await secondList.json()).terminals[0];
      await rejectInvalid(firstList, {
        ...firstScope,
        op: "clean",
        version: beforeStop.version,
      });
      await rejectInvalid(firstList, {
        ...firstScope,
        op: "terminate",
        version: afterStop.version,
        itemId: other.itemId,
        processId: other.processId,
      });
      await panel.getByText(/确认结束当前对话的全部后台终端/).waitFor();
      await waitRow("second-one");
      await panel.getByRole("button", { name: "取消", exact: true }).click();
      await waitRow("second-two");
      assert.equal(await terminals.count(), 2);
      await panel
        .getByRole("button", { name: "结束全部后台终端", exact: true })
        .click();
      await panel
        .getByRole("button", { name: "确认结束", exact: true })
        .click();
      await panel
        .getByText("当前对话没有运行中的后台终端", { exact: true })
        .waitFor();
      await page.keyboard.press("Escape");

      await page.reload();
      await page.getByText("project", { exact: true }).first().click();
      await l(".thread")
        .getByText("start background first", { exact: true })
        .click();
      await command("ps");
      await waitRow("first-two");
      assert.equal(await terminals.count(), 1);
      await panel
        .getByRole("button", { name: "结束全部后台终端", exact: true })
        .click();
      await panel
        .getByRole("button", { name: "确认结束", exact: true })
        .click();
      await panel
        .getByText("当前对话没有运行中的后台终端", { exact: true })
        .waitFor();
      assert.equal(launched.size, 2);
      assert.equal(
        request,
        4,
        "Terminal management must not submit any model turn",
      );
      console.log(
        "CLI background terminals: list after completion, cancel, terminate one, scoped clean, stale and cross-thread rejection, reopen persistence OK",
      );
    },
    async ({ home }) => {
      await writeFile(
        join(home, "config.toml"),
        `
model_provider = "fixture"
model = "m0-offline"
sandbox_mode = "read-only"
approval_policy = "never"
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
  server.close();
}
