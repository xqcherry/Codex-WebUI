import assert from "node:assert/strict";
import { createServer } from "node:http";
import { once } from "node:events";
import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import { threadByTitle, localBrowser } from "./local-browser.mjs";

const first = [
  "Copy fixture reply.",
  "",
  "```js",
  "const first = 1;",
  "```",
  "",
  "> A quoted line.",
  "> A second line.",
  "",
  "```sh",
  "printf copy-fixture",
  "```",
].join("\n");
let replies = 0;
const model = createServer(async (req, res) => {
  if (req.method !== "POST" || req.url !== "/v1/responses")
    return res.writeHead(404).end();
  for await (const _ of req) {
  }
  const id = "copy_" + ++replies;
  const text = replies === 1 ? first : "A separate response";
  res.writeHead(200, { "Content-Type": "text/event-stream" });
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
await once(model, "listening");
try {
  await localBrowser(
    async ({ page, l }) => {
      await page
        .context()
        .grantPermissions(["clipboard-read", "clipboard-write"], {
          origin: new URL(page.url()).origin,
        });
      const dialog = page.getByRole("dialog", {
        name: "复制到剪贴板",
        exact: true,
      });
      const box = page.getByLabel("消息", { exact: true });
      async function submit(text) {
        await box.fill(text);
        await box.press("Enter");
      }
      async function clipboard(button, expected, keyboard = false) {
        const item = dialog.getByRole("button", { name: button });
        if (keyboard) await item.press("Enter");
        else await item.click();
        await dialog
          .getByRole("status")
          .getByText("已复制", { exact: true })
          .waitFor();
        assert.equal(
          await page.evaluate(() => navigator.clipboard.readText()),
          expected,
        );
      }
      await submit("/copy");
      await dialog.getByText("没有可复制的回复").waitFor();
      await page.keyboard.press("Escape");
      assert.equal(replies, 0);

      await submit("Request the first clipboard response");
      await l(".scroll")
        .getByText("Copy fixture reply.", { exact: true })
        .waitFor();
      await l(".execution").waitFor({ state: "hidden" });
      await submit("/copy");
      assert.equal(await dialog.locator("li").count(), 4);
      if(process.env.TOOL_SHOTS) await dialog.screenshot({path:join(process.env.TOOL_SHOTS,"copy.png")});
      await clipboard(/^完整回复/, first);
      await clipboard(/^js · 代码块/, "const first = 1;\n", true);
      await clipboard(/^引文/, "A quoted line.\nA second line.\n");
      await clipboard(/^sh · 代码块/, "printf copy-fixture\n");
      await page.keyboard.press("Escape");
      assert.equal(replies, 1);

      await page.getByRole("button", { name: "新对话", exact: true }).click();
      await submit("Request the separate clipboard response");
      await l(".scroll")
        .getByText("A separate response", { exact: true })
        .waitFor();
      await l(".execution").waitFor({ state: "hidden" });
      await submit("/copy");
      assert.equal(await dialog.locator("li").count(), 1);
      await clipboard(/^完整回复/, "A separate response");
      await page.keyboard.press("Escape");
      await threadByTitle(page.locator("aside nav"), "Request the first clipboard response")
        .click();
      await l(".scroll")
        .getByText("Copy fixture reply.", { exact: true })
        .waitFor();
      await submit("/copy");
      await clipboard(/^完整回复/, first);
      await page.keyboard.press("Escape");
      await submit("/history");
      const search=page.getByLabel("搜索已发送的输入");
      await search.fill("clipboard");
      if(process.env.TOOL_SHOTS) await l("dialog[open]").screenshot({path:join(process.env.TOOL_SHOTS,"history.png")});
      await search.press("ArrowDown");
      await page.keyboard.press("Enter");
      assert.equal(await box.inputValue(),"Request the first clipboard response");
      assert.equal(replies, 2);
      console.log(
        "CLI /copy: exact Chromium clipboard bytes for whole response, fenced code and quotes; empty and cross-chat isolation OK",
      );
    },
    ({ home }) =>
      writeFile(
        join(home, "config.toml"),
        `
model_provider = "fixture"
model = "m0-offline"
[model_providers.fixture]
name = "Fixture"
base_url = "http://127.0.0.1:${model.address().port}/v1"
wire_api = "responses"
request_max_retries = 0
stream_max_retries = 0
`,
      ),
  );
} finally {
  model.closeAllConnections();
  model.close();
}
