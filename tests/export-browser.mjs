import assert from "node:assert/strict";
import { createServer } from "node:http";
import { once } from "node:events";
import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { localBrowser } from "./local-browser.mjs";

const prompt = "Give a result for the export fixture";
const answer = "Export fixture reply.\n\n> Quote in the exported response.";
const expected =
  "# Codex conversation\n\n## User\n\n" +
  prompt +
  "\n\n## Assistant\n\n" +
  answer +
  "\n";
let requests = 0;
const model = createServer(async (req, res) => {
  if (req.method !== "POST" || req.url !== "/v1/responses")
    return res.writeHead(404).end();
  for await (const _ of req) {
  }
  const id = "export_" + ++requests;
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
        content: [{ type: "output_text", text: answer }],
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
      const box = page.getByLabel("消息", { exact: true });
      const dialog = page.getByRole("dialog", {
        name: "导出 Markdown",
        exact: true,
      });
      const filename = dialog.getByLabel("Markdown 文件名", { exact: true });
      const copy = dialog.getByRole("button", {
        name: "复制 Markdown",
        exact: true,
      });
      const save = dialog.getByRole("button", {
        name: "下载 Markdown",
        exact: true,
      });
      await box.fill(prompt);
      await box.press("Enter");
      await l(".scroll")
        .getByText("Export fixture reply.", { exact: true })
        .waitFor();
      await l(".execution").waitFor({ state: "hidden" });
      await box.fill("/export");
      await box.press("Enter");
      await copy.waitFor();
      assert.match(
        await filename.inputValue(),
        /^codex-session-[\da-f-]+\.md$/,
      );
      await copy.click();
      await dialog
        .getByRole("status")
        .getByText("已复制 Markdown", { exact: true })
        .waitFor();
      assert.equal(
        await page.evaluate(() => navigator.clipboard.readText()),
        expected,
      );
      await page.keyboard.press("Escape");

      // Preparing an export from the thread menu must not transfer the editor draft.
      const draft = "unsent draft must stay here";
      await box.fill(draft);
      await page.getByTitle("对话操作", { exact: true }).click();
      await page
        .getByRole("menuitem", { name: "导出 Markdown", exact: true })
        .click();
      await filename.fill("../fixture");
      await save.click();
      await dialog
        .getByRole("alert")
        .getByText("请输入 Markdown 文件名，不含路径", { exact: true })
        .waitFor();
      await filename.fill("会话记录");
      const downloading = page.waitForEvent("download");
      await save.click();
      const artifact = await downloading;
      assert.equal(artifact.suggestedFilename(), "会话记录.md");
      assert.equal(await readFile(await artifact.path(), "utf8"), expected);
      assert.equal(await box.inputValue(), draft);
      assert.equal(requests, 1);
      console.log(
        "CLI /export: native transcript bytes match real clipboard and named download; filename validation and draft exclusion OK",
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
`,
      ),
  );
} finally {
  model.closeAllConnections();
  model.close();
}
