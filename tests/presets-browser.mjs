import { pickChoice } from "./choice-menu.mjs";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { once } from "node:events";
import { readFile, writeFile, appendFile } from "node:fs/promises";
import { join } from "node:path";
import { parse } from "smol-toml";
import { localBrowser } from "./local-browser.mjs";

const requests = [];
const model = createServer(async (req, res) => {
  if (req.method !== "POST" || req.url !== "/v1/responses")
    return res.writeHead(404).end();
  requests.push(
    JSON.parse(Buffer.concat(await Array.fromAsync(req)).toString()),
  );
  const id = "preset_" + requests.length;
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
        content: [{ type: "output_text", text: "Preset fixture response" }],
      },
    },
    { type: "response.completed", response: { id, status: "completed" } },
  ])
    res.write("data: " + JSON.stringify(event) + "\n\n");
  res.end();
}).listen(0, "127.0.0.1");
await once(model, "listening");
const raw = `# Preserve unrelated settings.
model_provider = "fixture"
model = "m0-offline"

[model_providers.fixture]
name = "Fixture"
base_url = "http://127.0.0.1:${model.address().port}/v1"
wire_api = "responses"

[tui]
theme = "default"

[tui.presets.1]
input = "/status" # Written by CLI

[tui.presets.2]
input = "/unsupported-action --flag"

[tui.presets.3]
input = "/plan Plan from native preset"
`;
try {
  await localBrowser(
    async ({ page, l, home }) => {
      const file = join(home, "config.toml");
      const config = () => readFile(file, "utf8");
      const dialog = page.getByRole("dialog", { name: "预设", exact: true });
      const box = page.getByLabel("消息", { exact: true });
      const button = (root, name) =>
        root.getByRole("button", { name, exact: true });
      const open = () => button(page, "预设").click();
      const close = () => page.keyboard.press("Escape");
      const slot = (n, action) => button(dialog, action + "槽位 " + n);
      const text = "Write from preset.\nKeep the second line.";
      const draft = "Unsaved composer draft";

      await box.fill("/plan");
      const planAvailable = await l("#slash-plan").isEnabled();
      await box.fill("/presets");
      await box.press("Enter");
      await slot(1, "运行").waitFor();
      const category = button(dialog, "预设类型");
      await pickChoice(page, category, { key: "model" });
      assert.equal(await slot(1, "运行").count(), 0);
      await pickChoice(page, category, { key: "" });
      const search = dialog.getByLabel("搜索预设");
      await search.pressSequentially("1");
      assert.equal(await search.inputValue(), "1");
      assert.equal(await slot(3, "运行").count(), 0);
      await search.fill("");
      await slot(1, "运行").press("1");
      await page
        .getByRole("dialog", { name: "会话状态", exact: true })
        .waitFor();
      await close();
      assert.equal(requests.length, 0);

      await box.fill(draft);
      await open();
      await slot(2, "运行").click();
      await dialog
        .getByRole("alert")
        .getByText("当前 WebUI 不支持此预设命令或参数")
        .waitFor();
      await button(dialog, "新建预设").click();
      assert.equal(await slot(4, "选择").getAttribute("aria-pressed"), "true");
      await slot(1, "选择").click();
      await dialog
        .getByLabel("提示语或斜杠命令", { exact: true })
        .fill("Replace?");
      await button(dialog, "预览变更").click();
      await dialog.getByText("/status", { exact: true }).waitFor();
      await dialog.getByText("Replace?", { exact: true }).waitFor();
      await button(dialog, "取消").click();
      assert.equal(await config(), raw);
      assert.equal(await slot(1, "选择").getAttribute("aria-pressed"), "true");
      await slot(0, "选择").click();
      await dialog.getByLabel("预设名称", { exact: true }).fill("多行预设");
      await dialog.getByLabel("提示语或斜杠命令", { exact: true }).fill(text);
      await button(dialog, "预览变更").click();
      await button(dialog, "确认保存").waitFor();
      assert.equal(await config(), raw);
      await button(dialog, "确认保存").click();
      await dialog.getByRole("status").getByText("预设已保存并核对").waitFor();
      assert.deepEqual(
        { ...parse(await config()).tui.presets[0] },
        {
          input: text,
          label: "多行预设",
        },
      );
      assert((await config()).includes('input = "/status" # Written by CLI'));
      assert.equal(parse(await config()).tui.theme, "default");

      await slot(0, "运行").click();
      await l(".scroll")
        .getByText("Preset fixture response", { exact: true })
        .waitFor();
      await l(".execution").waitFor({ state: "hidden" });
      assert.equal(requests.length, 1);
      assert(
        JSON.stringify(requests[0].input).includes("Keep the second line."),
      );
      assert(!JSON.stringify(requests[0].input).includes(draft));
      await button(page, "新对话").click();
      assert.equal(await box.inputValue(), draft);

      await open();
      await slot(0, "管理").click();
      await slot(0, "编辑").click();
      await dialog.getByLabel("预设名称", { exact: true }).fill("");
      await button(dialog, "预览变更").click();
      await button(dialog, "确认保存").waitFor();
      await appendFile(file, "\n# Edited independently after preview.\n");
      await button(dialog, "确认保存").click();
      await dialog
        .getByRole("alert")
        .getByText("预设配置已变化，你的修改已保留")
        .waitFor();
      assert.equal(parse(await config()).tui.presets[0].label, "多行预设");

      assert.equal(
        await dialog.getByLabel("预设名称", { exact: true }).inputValue(),
        "",
      );
      await button(dialog, "放弃草稿并采用当前值").click();
      await slot(0, "管理").click();
      await slot(0, "编辑").click();
      await dialog.getByLabel("预设名称", { exact: true }).fill("");
      await button(dialog, "预览变更").click();
      await button(dialog, "确认保存").click();
      await dialog.getByRole("status").getByText("预设已保存并核对").waitFor();
      assert.deepEqual(
        { ...parse(await config()).tui.presets[0] },
        { input: text },
      );
      assert(
        (await config()).includes("# Edited independently after preview."),
      );
      await slot(0, "管理").click();
      await slot(0, "删除").click();
      await button(dialog, "确认保存").click();
      await dialog.getByRole("status").getByText("预设已保存并核对").waitFor();
      await slot(0, "运行").waitFor({ state: "hidden" });
      assert.equal(parse(await config()).tui.presets[0], undefined);
      assert.equal(parse(await config()).tui.presets[1].input, "/status");
      assert.equal(requests.length, 1);
      await slot(3, "运行").click();
      if (!planAvailable) {
        await dialog.getByText("当前 WebUI 不支持此预设命令或参数").waitFor();
        assert.equal(requests.length, 1);
        await close();
        assert.equal(await box.inputValue(), draft);
        console.log(
          "Preset CRUD, search, stale conflict and unsupported plan rejection OK",
        );
        return;
      }
      await l(".scroll")
        .getByText("Preset fixture response", { exact: true })
        .waitFor();
      await l(".execution").waitFor({ state: "hidden" });
      assert.equal(requests.length, 2);
      assert(
        JSON.stringify(requests[1].input).includes("Plan from native preset"),
      );
      assert(!JSON.stringify(requests[1].input).includes(draft));
      await button(page, "新对话").click();
      assert.equal(await box.inputValue(), draft);
      console.log(
        "CLI /presets: native slots create/edit/delete and config conflict; slash recall, multiline prompt and draft isolation OK",
      );
    },
    ({ home }) => writeFile(join(home, "config.toml"), raw, { mode: 0o600 }),
  );
} finally {
  model.closeAllConnections();
  model.close();
}
