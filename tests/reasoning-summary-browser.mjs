import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { once } from "node:events";
import {
  appendFile,
  mkdir,
  readFile,
  unlink,
  writeFile,
} from "node:fs/promises";
import { createServer } from "node:http";
import { join } from "node:path";
import { parse } from "smol-toml";
import { localBrowser } from "./local-browser.mjs";
import { pickChoice } from "./choice-menu.mjs";

// Use the installed CLI to build this payload. The loopback endpoint only
// captures the public summary option and supplies a deterministic message.
const calls = [];
const server = createServer(async (req, res) => {
  if (req.method !== "POST" || req.url !== "/v1/responses")
    return res.writeHead(404).end();
  const n = calls.push(JSON.parse(Buffer.concat(await Array.fromAsync(req))));
  const id = "summary_fixture_" + n;
  res.writeHead(200, { "Content-Type": "text/event-stream" });
  for (const event of [
    { type: "response.created", response: { id } },
    {
      type: "response.output_item.done",
      output_index: 0,
      item: {
        type: "message",
        role: "assistant",
        id: id + "_message",
        status: "completed",
        content: [{ type: "output_text", text: "Fixture summary turn " + n }],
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
    async ({ page, cwd, home, l }) => {
      const file = join(home, "config.toml");
      const modelConfig = () => readFile(file, "utf8").then(parse);
      const projectFile = join(cwd, ".codex", "config.toml");
      const scoped = 'model_reasoning_summary = "detailed"\n';
      const box = page.getByLabel("消息", { exact: true });
      const field = page.getByRole("button", {
        name: "用户推理摘要默认值",
        exact: true,
      });
      const button = (name) => page.getByRole("button", { name, exact: true });
      const panel = l(".reasoningSummary");
      const choice = (key) => pickChoice(page, field, { key });
      const save = async () => {
        await button("保存推理摘要设置").click();
        await panel.getByText("推理摘要设置已保存并核对").waitFor();
      };
      const command = async (text) => {
        await box.fill(text);
        await box.press("Enter");
      };
      const open = async () => {
        await command("/config");
        const account = button("账号与模型");
        if (await account.isVisible()) await account.click();
        await button("推理摘要设置").click();
        await field.waitFor();
      };
      const close = async () => {
        await page.keyboard.press("Escape");
        await panel.waitFor({ state: "hidden" });
      };
      const expectSummary = async (label) => {
        await panel
          .getByText("当前项目实际值：" + label, { exact: true })
          .waitFor();
      };
      async function turn(text, expected) {
        const n = calls.length;
        await command(text);
        await l(".scroll article")
          .getByText("Fixture summary turn " + (n + 1), { exact: true })
          .waitFor();
        await l(".execution").waitFor({ state: "hidden" });
        assert.equal(calls.length, n + 1);
        assert.equal(calls[n].reasoning?.summary ?? null, expected);
      }

      await open();
      await expectSummary("沿用模型默认");
      const original = await readFile(file, "utf8");
      await appendFile(file, "\n# changed outside the browser\n");
      await choice("concise");
      await button("保存推理摘要设置").click();
      await panel
        .getByRole("alert")
        .getByText("推理摘要配置已变化，请重新读取")
        .waitFor();
      assert.equal(
        await readFile(file, "utf8"),
        original + "\n# changed outside the browser\n",
      );
      await button("重新读取推理摘要设置").click();
      await choice("concise");
      await save();
      assert.equal((await modelConfig()).model_reasoning_summary, "concise");
      assert(
        (await readFile(file, "utf8")).includes(
          "# changed outside the browser",
        ),
      );
      await expectSummary("简洁");
      await close();
      await turn("First isolated reasoning summary test", "concise");

      await mkdir(join(cwd, ".codex"), { mode: 0o700 });
      await writeFile(projectFile, scoped, { mode: 0o600 });
      await command("/new");
      await open();
      await panel.getByText("由项目或其他配置层覆盖").waitFor();
      await close();
      await turn("Second isolated reasoning summary test", "detailed");

      await page.reload();
      // Reload starts at Home. Re-select the registered project before
      // expecting project-specific effective values in settings.
      await l("nav .folder")
        .filter({ has: page.locator('button[aria-description="~/project"]') })
        .getByTitle("新建项目对话")
        .click();
      await open();
      await choice("none");
      await save();
      assert.equal((await modelConfig()).model_reasoning_summary, "none");
      await panel.getByText("由项目或其他配置层覆盖").waitFor();
      assert.equal(await readFile(projectFile, "utf8"), scoped);
      await close();
      await unlink(projectFile);
      await command("/new");
      await turn("Third isolated reasoning summary test", null);
      await open();
      await choice("inherit");
      await save();
      assert(!Object.hasOwn(await modelConfig(), "model_reasoning_summary"));
      console.log(
        "Native reasoning summaries: concise/detailed on new requests, project priority and preservation, stale protection, none and reset OK",
      );
    },
    async ({ cwd, home, root }) => {
      execFileSync("git", ["init", "-q", cwd], {
        env: { HOME: root, PATH: process.env.PATH },
      });
      await writeFile(
        join(home, "config.toml"),
        `model = "gpt-6.3-astra"
model_provider = "fixture"
[model_providers.fixture]
name = "Fixture"
base_url = "http://127.0.0.1:${server.address().port}/v1"
wire_api = "responses"
request_max_retries = 0
stream_max_retries = 0
[projects.${JSON.stringify(cwd)}]
trust_level = "trusted"
`,
        { mode: 0o600 },
      );
    },
  );
} finally {
  server.closeAllConnections();
  server.close();
}
