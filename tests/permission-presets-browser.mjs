// Installed CLI and Chromium, with only the model response served on loopback.
import assert from "node:assert/strict";
import { once } from "node:events";
import { createServer } from "node:http";
import { glob, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { parse } from "smol-toml";
import { localBrowser } from "./local-browser.mjs";
import { formatPermissionPreset } from "../packages/protocol/src/permission-preset.mts";

const calls = [];
const policy = {
  granular: {
    sandbox_approval: false,
    rules: true,
    skill_approval: false,
    request_permissions: true,
    mcp_elicitations: true,
  },
};
const settings = { profile: ":read-only", policy, reviewer: "auto_review" };
const command = formatPermissionPreset(settings);
const server = createServer(async (req, res) => {
  if (req.url !== "/v1/responses" || req.method !== "POST") {
    res.writeHead(404).end();
    return;
  }
  const n = calls.push(
    JSON.parse(Buffer.concat(await Array.fromAsync(req)).toString()),
  );
  const id = "permission_preset_" + n;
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
        content: [
          { type: "output_text", text: "permission-preset-fixture-" + n },
        ],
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
      const button = (root, name) =>
        root.getByRole("button", { name, exact: true });
      const dialog = page.getByRole("dialog", { name: "预设", exact: true });
      const mode = page.getByRole("dialog", {
        name: "权限",
        exact: true,
      });
      const confirmation = mode.getByRole("group", {
        name: "确认权限更改",
        exact: true,
      });
      const presets = () => button(page, "预设").click();
      const file = join(home, "config.toml");
      const original = await readFile(file, "utf8");
      const draft = "Draft stays outside permission presets";
      await box.fill(draft);
      await presets();
      await dialog.getByText("从当前设置生成", { exact: true }).click();
      await button(dialog, "从当前权限设置生成").click();
      assert.equal(
        await dialog
          .getByLabel("提示语或斜杠命令", { exact: true })
          .inputValue(),
        command,
      );
      await button(dialog, "选择槽位 2").click();
      await button(dialog, "预览变更").click();
      await button(dialog, "确认保存").waitFor();
      assert.equal(await readFile(file, "utf8"), original);
      await button(dialog, "确认保存").click();
      await dialog.getByRole("status").getByText("预设已保存并核对").waitFor();
      const config = await readFile(file, "utf8");
      assert.equal(parse(config).tui.presets[2].input, command);
      await page.keyboard.press("Escape");

      const modeControl = l(".editor").getByRole("button", {
        name: "权限",
        exact: true,
      });
      await modeControl.click();
      await button(mode, "请求审批").click();
      await mode.waitFor({ state: "hidden" });
      assert.match(await modeControl.innerText(), /请求审批/);

      await presets();
      await button(dialog, "运行槽位 2").press("2");
      await confirmation.waitFor();
      assert.equal(await button(mode, "应用到当前对话").count(), 0);
      await confirmation.getByText(":read-only", { exact: true }).waitFor();
      await confirmation.getByText("auto_review", { exact: true }).waitFor();
      assert.match(await confirmation.innerText(), /"rules":\s*true/);
      await button(confirmation, "取消").click();
      await page.keyboard.press("Escape");
      assert.match(await modeControl.innerText(), /请求审批/);
      assert.equal(await box.inputValue(), draft);
      assert.equal(calls.length, 0);

      await presets();
      await button(dialog, "运行槽位 2").click();
      await button(confirmation, "确认权限更改").click();
      await mode.waitFor({ state: "hidden" });
      assert.match(await modeControl.innerText(), /:read-only/);
      assert.equal(await box.inputValue(), draft);
      assert.equal(calls.length, 0);
      await box.fill("Verify the native policy from the stored recipe");
      await box.press("Enter");
      await l(".scroll article")
        .getByText("permission-preset-fixture-1", { exact: true })
        .waitFor();
      await l(".execution").waitFor({ state: "hidden" });
      assert.equal(calls.length, 1);
      const contexts = [];
      for await (const path of glob("sessions/**/*.jsonl", { cwd: home })) {
        const lines = (await readFile(join(home, path), "utf8"))
          .trim()
          .split("\n");
        for (const { type, payload } of lines.map(JSON.parse))
          if (type === "turn_context") contexts.push(payload);
      }
      assert.equal(contexts.length, 1);
      assert.equal(contexts[0].sandbox_policy.type, "read-only");
      assert.deepEqual(contexts[0].approval_policy, policy);
      assert.equal(contexts[0].approvals_reviewer, "auto_review");
      assert.equal(await readFile(file, "utf8"), config);

      await box.fill(
        "/permissions missing-profile --approval-policy=never --reviewer=user",
      );
      await box.press("Enter");
      await confirmation
        .getByText("当前项目不允许选择此权限配置", { exact: true })
        .waitFor();
      assert.equal(
        await button(confirmation, "确认权限更改").isDisabled(),
        true,
      );
      assert.equal(calls.length, 1);
      await page.keyboard.press("Escape");
      await modeControl.click();
      const desktop = page.viewportSize();
      for (const size of [desktop, { width: 360, height: 640 }]) {
        await page.setViewportSize(size);
        await button(mode, "仅限只读").click();
        await mode.waitFor({ state: "hidden" });
        await modeControl.click();
        await button(mode, "完全访问").click();
        await confirmation.waitFor();
        for (const item of [mode, button(confirmation, "取消"), button(confirmation, "确认权限更改")]) {
          const rect = await item.boundingBox();
          assert(rect && rect.x >= 0 && rect.y >= 0 && rect.x + rect.width <= size.width + 1 && rect.y + rect.height <= size.height + 1);
        }
        assert(await button(confirmation, "取消").evaluate(el => document.activeElement === el));
        await page.keyboard.press("Enter");
        assert.equal(await button(mode, "仅限只读").getAttribute("aria-pressed"), "true");
        assert(await button(mode, "完全访问").evaluate(el => document.activeElement === el));
      }
      await page.keyboard.press("Escape");
      await mode.waitFor({ state: "hidden" });
      console.log(
        "CLI permission preset: native capture, cancel and confirm, granular policy and reviewer in the actual turn, blocked profile, config isolation OK",
      );
    },
    ({ home }) =>
      writeFile(
        join(home, "config.toml"),
        `
model = "gpt-6.3-astra"
model_provider = "fixture"
default_permissions = ":read-only"
approvals_reviewer = "auto_review"
approval_policy = { granular = { sandbox_approval = false, rules = true, skill_approval = false, request_permissions = true, mcp_elicitations = true } }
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
