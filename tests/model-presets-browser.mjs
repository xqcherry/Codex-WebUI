// Installed CLI and a real browser; only the remote model response is a loopback fixture.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { once } from "node:events";
import { createServer } from "node:http";
import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { parse } from "smol-toml";
import { codexLauncher } from "../apps/bff/compat.mts";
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
  const id = "model_preset_" + n;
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
        content: [{ type: "output_text", text: "model-preset-fixture-" + n }],
      },
    },
    { type: "response.completed", response: { id, status: "completed" } },
  ])
    res.write("data: " + JSON.stringify(event) + "\n\n");
  res.end();
}).listen(0, "127.0.0.1");
await once(server, "listening");
let selected, cliDefault, selectedEffort;
const launcher = await codexLauncher();
try {
  await localBrowser(
    async ({ page, home, l }) => {
      const box = page.getByLabel("消息", { exact: true });
      const button = (root, name) =>
        root.getByRole("button", { name, exact: true });
      const dialog = page.getByRole("dialog", { name: "预设", exact: true });
      const presets = () => button(page, "预设").click();
      const config = async () =>
        parse(await readFile(join(home, "config.toml"), "utf8"));
      const command =
        "/model " +
        selected.slug +
        " --reasoning=" +
        selectedEffort +
        " --speed=fast";
      const draft = "Unsent draft before model recall";
      async function send(text) {
        const i = calls.length;
        await box.fill(text);
        await box.press("Enter");
        await l(".scroll article")
          .getByText("model-preset-fixture-" + (i + 1), { exact: true })
          .waitFor();
        await l(".execution").waitFor({ state: "hidden" });
        assert.equal(calls.length, i + 1);
        return calls[i];
      }
      await box.fill(command);
      await box.press("Enter");
      const tier = l(".editor").getByRole("button", {
        name: "服务档位",
        exact: true,
      });
      await tier.and(l('[data-fast="true"]')).waitFor();
      await box.fill(draft);
      await presets();
      await dialog.getByText("从当前设置生成", { exact: true }).click();
      await button(dialog, "从当前模型设置生成").click();
      assert.equal(
        await dialog
          .getByLabel("提示语或斜杠命令", { exact: true })
          .inputValue(),
        command,
      );
      await button(dialog, "选择槽位 4").click();
      await button(dialog, "预览变更").click();
      await button(dialog, "确认保存").waitFor();
      assert.equal((await config()).tui?.presets?.[4], undefined);
      await button(dialog, "确认保存").click();
      await dialog.getByRole("status").getByText("预设已保存并核对").waitFor();
      assert.equal((await config()).tui.presets[4].input, command);
      assert.equal((await config()).model, cliDefault.slug);
      await page.keyboard.press("Escape");
      assert.equal(await box.inputValue(), draft);
      assert.equal(calls.length, 0);
      const initial = await send("First selected model turn");
      assert.equal(initial.model, selected.slug);
      assert.equal(initial.service_tier, "priority");
      assert.equal(initial.reasoning?.effort, selectedEffort);

      // The new conversation uses CLI defaults until this slot is explicitly recalled.
      await button(page, "新对话").click();
      await tier.and(l('[data-fast="true"]')).waitFor({ state: "hidden" });
      const defaultTurn = await send("Separate native default turn");
      assert.equal(defaultTurn.model, cliDefault.slug);
      assert.equal(defaultTurn.service_tier ?? null, null);
      await box.fill(draft);
      await presets();
      await button(dialog, "运行槽位 4").press("4");
      await tier.and(l('[data-fast="true"]')).waitFor();
      assert.equal(await box.inputValue(), draft);
      assert.equal(calls.length, 2);
      await box.fill(
        "/model " +
          cliDefault.slug +
          " --reasoning=not-supported --speed=standard",
      );
      await box.press("Enter");
      await page
        .getByText("所选模型不支持该推理强度", { exact: true })
        .waitFor();
      await tier.and(l('[data-fast="true"]')).waitFor();
      const recalled = await send("Recalled model turn");
      assert.equal(recalled.model, selected.slug);
      assert.equal(recalled.service_tier, "priority");
      assert.equal(recalled.reasoning?.effort, selectedEffort);
      console.log(
        "CLI model preset: native command capture and recall, invalid effort rejection, scoped drafts and model/effort/tier on wire OK",
      );
    },
    async ({ home, root }) => {
      const bundled = JSON.parse(
        execFileSync(launcher, ["debug", "models", "--bundled"], {
          encoding: "utf8",
          env: { PATH: process.env.PATH, HOME: root, CODEX_HOME: home },
        }),
      );
      const models = bundled.models.filter(
        (entry) => entry.visibility === "list",
      );
      selected = models.find(
        (entry) =>
          entry.service_tiers?.some((tier) => tier.id === "priority") &&
          entry.supported_reasoning_levels?.some(
            (option) => option.effort === "low",
          ),
      );
      cliDefault = models.find(
        (entry) => entry.slug !== selected?.slug && !entry.default_service_tier,
      );
      assert(selected && cliDefault);
      selectedEffort = "low";
      const catalog = join(home, "models.json");
      await writeFile(catalog, JSON.stringify(bundled));
      await writeFile(
        join(home, "config.toml"),
        `
model = ${JSON.stringify(cliDefault.slug)}
model_provider = "fixture"
model_catalog_json = ${JSON.stringify(catalog)}
service_tier = "default"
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
  server.closeAllConnections();
  server.close();
}
