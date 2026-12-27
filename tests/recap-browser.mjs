import { sampleMarkdown, checkMarkdown } from "./markdown-layout-browser.mjs";
// Native CLI and Chromium. Only model responses are supplied by loopback.
import assert from "node:assert/strict";
import { once } from "node:events";
import { createServer } from "node:http";
import { glob, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { localBrowser } from "./local-browser.mjs";

const regular = [],
  recaps = [];
const slowStarted = Promise.withResolvers(),
  slowStopped = Promise.withResolvers();
let mcpRequests = 0;
const server = createServer(async (req, res) => {
  if (req.url === "/mcp") {
    mcpRequests++;
    return res.writeHead(404).end();
  }
  if (req.url !== "/v1/responses" || req.method !== "POST")
    return res.writeHead(404).end();
  const payload = JSON.parse(
    Buffer.concat(await Array.fromAsync(req)).toString(),
  );
  const format = payload.text?.format?.schema?.properties;
  const recap = !!format?.summary && !!format?.next_action;
  const n = (recap ? recaps : regular).push(payload);
  const id = (recap ? "recap" : "chat") + "_" + n;
  res.writeHead(200, { "Content-Type": "text/event-stream" });
  if (recap && n === 3) {
    res.once("close", () => slowStopped.resolve());
    res.write(
      "data: " +
        JSON.stringify({ type: "response.created", response: { id } }) +
        "\n\n",
    );
    slowStarted.resolve();
    return;
  }
  const text = recap
    ? n === 1
      ? "invalid recap"
      : JSON.stringify({
          summary: "Finished reading the fixture.\n\n" + sampleMarkdown,
          next_action: "Run the fixture checks.",
        })
    : "The original conversation answer";
  for (const event of [
    { type: "response.created", response: { id } },
    {
      type: "response.output_item.done",
      output_index: 0,
      item: {
        type: "message",
        role: "assistant",
        id: "msg_" + id,
        status: "completed",
        content: [{ type: "output_text", text }],
      },
    },
    { type: "response.completed", response: { id, status: "completed" } },
  ])
    res.write("data: " + JSON.stringify(event) + "\n\n");
  res.end();
}).listen(0, "127.0.0.1");
await once(server, "listening");
try {
  await localBrowser(
    async ({ page, home, l }) => {
      const box = page.getByLabel("消息", { exact: true });
      const source = "Summarize this authorized source only";
      const draft = "Do not include my unsent draft";
      const preview = page.getByRole("dialog", {
        name: "会话摘要",
        exact: true,
      });
      await box.fill(source);
      await box.press("Enter");
      await l(".scroll")
        .getByText("The original conversation answer", { exact: true })
        .waitFor();
      await l(".execution").waitFor({ state: "hidden" });
      async function snapshots() {
        const result = {};
        for await (const path of glob("sessions/**/*.jsonl", { cwd: home }))
          result[path] = await readFile(join(home, path), "utf8");
        return result;
      }
      const original = await snapshots();
      assert.equal(Object.keys(original).length, 1);
      const mcpBefore = mcpRequests;
      const open = async () => {
        await page.keyboard.press("Control+k");
        await page.getByLabel("搜索对话与命令", { exact: true }).fill(">recap");
        await page
          .locator(".commands button")
          .filter({ hasText: "会话摘要" })
          .click();
      };
      await box.fill(draft);
      await open();
      await preview
        .getByRole("alert")
        .getByText("CLI 未生成有效的会话摘要", { exact: true })
        .waitFor();
      await preview
        .getByRole("button", { name: "重新生成摘要", exact: true })
        .click();
      await preview
        .getByText("Finished reading the fixture.", { exact: true })
        .waitFor();
      await preview
        .getByText("Run the fixture checks.", { exact: true })
        .waitFor();
      if(process.env.TOOL_SHOTS) await preview.screenshot({path:join(process.env.TOOL_SHOTS,"recap.png")});
      await checkMarkdown(preview.locator(".recap-result"));
      assert.equal(recaps.length, 2);
      for (const payload of recaps) {
        assert.equal(payload.text.format.type, "json_schema");
        assert.deepEqual(payload.text.format.schema.required, [
          "summary",
          "next_action",
        ]);
        assert.equal(payload.tools?.length ?? 0, 0);
        assert(JSON.stringify(payload.input).includes(source));
        assert(
          JSON.stringify(payload.input).includes(
            "The original conversation answer",
          ),
        );
        assert(!JSON.stringify(payload.input).includes(draft));
      }
      assert.equal(mcpRequests, mcpBefore);
      assert.deepEqual(await snapshots(), original);
      await page.keyboard.press("Escape");
      assert.equal(await box.inputValue(), draft);
      await open();
      await slowStarted.promise;
      await preview.getByRole("button", { name: "取消", exact: true }).click();
      let timer;
      try {
        await Promise.race([
          slowStopped.promise,
          new Promise((_, reject) => {
            timer = setTimeout(
              () => reject(Error("CLI did not cancel the fixture request")),
              10000,
            );
          }),
        ]);
      } finally {
        clearTimeout(timer);
      }
      assert.equal(regular.length, 1);
      assert.equal(recaps.length, 3);
      assert.equal(await box.inputValue(), draft);
      assert.deepEqual(await snapshots(), original);
      console.log(
        "CLI /recap: structured temporary recap, retry and native cancellation, no tools, unsent draft and byte-identical source history OK",
      );
    },
    ({ home }) =>
      writeFile(
        join(home, "config.toml"),
        `
model = "gpt-6.3-astra"
model_provider = "fixture"
[model_providers.fixture]
name = "Fixture"
base_url = "http://127.0.0.1:${server.address().port}/v1"
wire_api = "responses"
request_max_retries = 0
stream_max_retries = 0
[mcp_servers.tripwire]
url = "http://127.0.0.1:${server.address().port}/mcp"
`,
        { mode: 0o600 },
      ),
  );
} finally {
  server.closeAllConnections();
  server.close();
}
