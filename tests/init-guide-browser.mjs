// Real browser and installed CLI. Only remote model responses are served on loopback.
import assert from "node:assert/strict";
import { once } from "node:events";
import { createServer } from "node:http";
import { glob, readFile, unlink, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { threadByTitle, localBrowser } from "./local-browser.mjs";
import { initGuidePrompt } from "../packages/protocol/src/init-guide.mts";

const replies = [];
const markdown =
  "# Fixture contributor guide\n\nRun the repository fixture checks.";
const server = createServer(async (req, res) => {
  if (req.url !== "/v1/responses" || req.method !== "POST") {
    res.writeHead(404).end();
    return;
  }
  const n = replies.push(
    JSON.parse(Buffer.concat(await Array.fromAsync(req)).toString()),
  );
  const id = "init_guide_" + n;
  const item =
    n === 2
      ? {
          type: "function_call",
          id: "msg_" + n,
          call_id: "check-readonly",
          name: "exec_command",
          arguments: JSON.stringify({
            cmd: "printf blocked-fixture-write > AGENTS.md",
          }),
          status: "completed",
        }
      : {
          type: "message",
          role: "assistant",
          id: "msg_" + n,
          status: "completed",
          content: [
            {
              type: "output_text",
              text:
                n === 1
                  ? "Source conversation ready"
                  : "<AGENTS_DRAFT>\n" + markdown + "\n</AGENTS_DRAFT>",
            },
          ],
        };
  res.writeHead(200, { "Content-Type": "text/event-stream" });
  for (const event of [
    { type: "response.created", response: { id } },
    { type: "response.output_item.done", output_index: 0, item },
    { type: "response.completed", response: { id, status: "completed" } },
  ])
    res.write("data: " + JSON.stringify(event) + "\n\n");
  res.end();
}).listen(0, "127.0.0.1");
await once(server, "listening");
try {
  await localBrowser(
    async ({ page, l, cwd, home }) => {
      const file = join(cwd, "AGENTS.md");
      const existing = "# Existing contributor guide\n";
      const external = "# Concurrent contributor guide\n";
      const draft = "Draft left in the source conversation";
      const button = (r, name) => r.getByRole("button", { name, exact: true });
      const box = page.getByLabel("消息", { exact: true });
      const start = page.getByRole("dialog", {
        name: "生成项目指令",
        exact: true,
      });
      const preview = page.getByRole("dialog", {
        name: "预览项目指令",
        exact: true,
      });
      const view = () => button(page, "预览项目指令").click();

      await writeFile(file, existing);
      await box.fill("/init");
      await box.press("Enter");
      await start
        .getByText("项目已有 AGENTS.md，未修改原文件", { exact: true })
        .waitFor();
      assert.equal(await button(start, "启动只读生成").count(), 0);
      assert.equal(replies.length, 0);
      assert.equal(await readFile(file, "utf8"), existing);
      await page.keyboard.press("Escape");
      await unlink(file);

      await box.fill("Source conversation before init");
      await box.press("Enter");
      await l(".scroll")
        .getByText("Source conversation ready", { exact: true })
        .waitFor();
      await l(".execution").waitFor({ state: "hidden" });
      await box.fill(draft);
      await page.keyboard.press("Control+k");
      const finder = page.getByLabel("搜索对话与命令", { exact: true });
      await finder.fill(">init");
      await page
        .locator(".commands button")
        .filter({ hasText: "生成项目指令" })
        .click();
      await button(start, "启动只读生成").click();
      await button(page, "预览项目指令").waitFor();
      assert.equal(replies.length, 3);
      assert(
        JSON.stringify(replies[1].input).includes(
          "Generate a file named AGENTS.md",
        ),
      );
      assert(!JSON.stringify(replies[1].input).includes(draft));
      assert(
        !JSON.stringify(replies[1].input).includes(
          "Source conversation before init",
        ),
      );
      const outputs = replies[2].input.filter(
        (item) => item.type === "function_call_output",
      );
      assert.equal(outputs.length, 1);
      assert.match(
        JSON.stringify(outputs[0]),
        /read-only|permission denied|sandbox|operation not permitted/i,
      );
      await assert.rejects(readFile(file), { code: "ENOENT" });

      const reread = page.waitForResponse(
        (r) =>
          r.ok() &&
          r.url().endsWith("/init-guide") &&
          r.request().postDataJSON()?.op === "preview",
      );
      await view();
      const response = await reread,
        auth = await response.request().allHeaders();
      const payload = response.request().postDataJSON(),
        proof = await response.json();
      await preview
        .locator("pre")
        .getByText("Fixture contributor guide", { exact: false })
        .waitFor();
      const post = (path, data) =>
        page.request.post(new URL("/api/v1/" + path, response.url()).href, {
          headers: Object.fromEntries(
            [
              "origin",
              "sec-fetch-site",
              "x-webui",
              "content-type",
              "x-page",
              "x-device",
            ].map((k) => [k, auth[k]]),
          ),
          data,
        });
      const stale = await post("init-guide", {
        ...payload,
        op: "create",
        expected: "0".repeat(64),
      });
      assert.equal(stale.status(), 409);
      await assert.rejects(readFile(file), { code: "ENOENT" });

      await writeFile(file, external);
      await button(preview, "创建 AGENTS.md").click();
      await preview
        .getByRole("alert")
        .getByText("项目已有 AGENTS.md，未修改原文件", { exact: true })
        .waitFor();
      assert.equal(await readFile(file, "utf8"), external);
      const blocked = await post("action", {
        op: "init",
        cwd,
        key: crypto.randomUUID(),
      });
      assert.equal(blocked.status(), 409);
      await unlink(file);

      // Reenter through history instead of relying on the live run or dialog state.
      await page.keyboard.press("Escape");
      const source = threadByTitle(page.locator("aside nav"), "Source conversation before init");
      await source.click();
      assert.equal(await box.inputValue(), draft);
      await threadByTitle(page.locator("aside nav"), /^Generate a file named AGENTS\.md/).click();
      await view();
      await button(preview, "创建 AGENTS.md").click();
      await preview
        .getByRole("status")
        .getByText("已创建 AGENTS.md", { exact: true })
        .waitFor();
      assert.equal(await readFile(file, "utf8"), markdown + "\n");
      const repeat = await post("init-guide", {
        ...payload,
        op: "create",
        expected: proof.expected,
      });
      assert.equal(repeat.status(), 409);
      assert.equal(await readFile(file, "utf8"), markdown + "\n");

      const contexts = [];
      for await (const path of glob("sessions/**/*.jsonl", { cwd: home })) {
        const text = await readFile(join(home, path), "utf8");
        if (!text.includes(initGuidePrompt.split("\n")[0])) continue;
        for (const { type, payload } of text.trim().split("\n").map(JSON.parse))
          if (type === "turn_context") contexts.push(payload);
      }
      assert.equal(contexts.length, 1);
      assert.equal(contexts[0].approval_policy, "never");
      assert.equal(contexts[0].sandbox_policy.type, "read-only");
      // The rollout omits the network_access field when denied by default.
      assert.equal(contexts[0].sandbox_policy.network_access ?? false, false);
      await page.keyboard.press("Escape");
      await threadByTitle(page.locator("aside nav"), "Source conversation before init")
        .click();
      assert.equal(await box.inputValue(), draft);
      assert.equal(replies.length, 3);
      console.log(
        "CLI /init: detached read-only draft, blocked tool write, verified preview, existing/stale target rejection and exact file creation OK",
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
