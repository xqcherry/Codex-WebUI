// The installed CLI writes both native transcripts. Only the model response is a fixture.
import assert from "node:assert/strict";
import { once } from "node:events";
import { createServer } from "node:http";
import { glob, mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { localBrowser } from "./local-browser.mjs";

const calls = [];
const server = createServer(async (req, res) => {
  if (req.url !== "/v1/responses" || req.method !== "POST") {
    res.writeHead(404).end();
    return;
  }
  const n = calls.push(
    JSON.parse(Buffer.concat(await Array.fromAsync(req)).toString()),
  );
  const id = "cd_" + n;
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
        content: [{ type: "output_text", text: "cd-fixture-" + n }],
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
    async ({ page, home, cwd, l }) => {
      const name = "other project";
      const target = join(cwd, name);
      await mkdir(target);
      const box = page.getByLabel("消息", { exact: true });
      const button = (r, name) => r.getByRole("button", { name, exact: true });
      const add = page.getByRole("dialog", { name: "添加项目", exact: true });
      const sourceText = "Source context must stay here";
      const destinationText = "Destination thread is separate";
      async function submit(value) {
        await box.fill(value);
        await box.press("Enter");
      }

      await submit(sourceText);
      await l(".scroll").getByText("cd-fixture-1", { exact: true }).waitFor();
      await l(".execution").waitFor({ state: "hidden" });
      const source = l("button.thread").and(
        page.getByTitle(sourceText, { exact: true }),
      );
      await submit("/cd .");
      await l(".scroll")
        .getByText("cd-fixture-1", { exact: true })
        .waitFor({ state: "hidden" });
      await source.waitFor();
      await source.click();

      await submit("/cd ..");
      await page
        .getByRole("alert")
        .getByText("目录不可用或受保护", { exact: true })
        .waitFor();
      await l(".scroll").getByText("cd-fixture-1", { exact: true }).waitFor();

      async function previewTarget() {
        await submit('/cd "./other project"');
        await add.waitFor();
        await button(add, "选择此文件夹").click();
        await button(add, "确认并添加").waitFor();
      }
      await previewTarget();
      await page.keyboard.press("Escape");
      assert.equal(await button(page, name).count(), 0);
      assert.equal(calls.length, 1);
      await source.click();
      await previewTarget();
      await button(add, "确认并添加").click();
      await add.waitFor({ state: "hidden" });
      await submit("/pwd");
      const pwd = page.getByRole("dialog", { name: "当前目录", exact: true });
      await pwd.getByText(target, { exact: true }).waitFor();
      await page.keyboard.press("Escape");
      assert.equal(calls.length, 1);
      await submit(destinationText);
      await l(".scroll").getByText("cd-fixture-2", { exact: true }).waitFor();
      await l(".execution").waitFor({ state: "hidden" });
      assert.equal(calls.length, 2);
      assert(!JSON.stringify(calls[1].input).includes(sourceText));

      const unsubmitted = "Destination draft survives the project picker";
      await box.fill(unsubmitted);
      await page.keyboard.press("Control+k");
      await page.getByLabel("搜索对话与命令", { exact: true }).fill(">cd");
      await page
        .locator(".commands button")
        .filter({ hasText: "切换工作目录" })
        .click();
      const picker = page.getByRole("dialog", {
        name: "选择项目",
        exact: true,
      });
      await button(picker, "project").click();
      await picker.waitFor({ state: "hidden" });
      await l("button.thread")
        .and(page.getByTitle(destinationText, { exact: true }))
        .click();
      assert.equal(await box.inputValue(), unsubmitted);

      const tapes = [];
      for await (const path of glob("sessions/**/*.jsonl", { cwd: home })) {
        const lines = (await readFile(join(home, path), "utf8"))
          .trim()
          .split("\n")
          .map(JSON.parse);
        if (!lines.some((row) => row.type === "turn_context")) continue;
        const session = lines.find(
          (row) => row.type === "session_meta",
        ).payload;
        const context = lines.find(
          (row) => row.type === "turn_context",
        ).payload;
        tapes.push({ path, cwd: session.cwd, contextCwd: context.cwd });
      }
      assert.equal(tapes.length, 2);
      assert.deepEqual(
        new Set(tapes.map((r) => r.cwd)),
        new Set([cwd, target]),
      );
      assert(tapes.every((r) => r.cwd === r.contextCwd));
      assert.equal(calls.length, 2);
      console.log(
        "CLI /cd: same-path fresh draft, authorization and cancellation, two distinct native working directories, original history and drafts preserved OK",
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
`,
        { mode: 0o600 },
      ),
  );
} finally {
  server.closeAllConnections();
  server.close();
}
