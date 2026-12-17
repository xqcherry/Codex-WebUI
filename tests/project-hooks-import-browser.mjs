import assert from "node:assert/strict";
import { once } from "node:events";
import {
  access,
  mkdir,
  readFile,
  stat,
  unlink,
  writeFile,
} from "node:fs/promises";
import { createServer } from "node:http";
import { join } from "node:path";
import { parse } from "smol-toml";
import { localBrowser } from "./local-browser.mjs";

let requests = 0;
const server = createServer(async (req, res) => {
  if (req.method !== "POST" || req.url !== "/v1/responses")
    return res.writeHead(404).end();
  const { input } = JSON.parse(Buffer.concat(await Array.fromAsync(req)));
  const prompt = input.filter((item) => item.role === "user").at(-1)
    ?.content?.[0]?.text;
  const id = "response_" + ++requests;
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
        content: [{ type: "output_text", text: "Answer to " + prompt }],
      },
    },
    { type: "response.completed", response: { id, status: "completed" } },
  ])
    res.write("data: " + JSON.stringify(event) + "\n\n");
  res.end();
}).listen(0, "127.0.0.1");
await once(server, "listening");

const command = 'bash "$CLAUDE_PROJECT_DIR/.claude/hooks/record.sh"';
const script = '#!/bin/sh\nprintf "hook ran\\n" >> hook-marker\n';
const missing = (path) => assert.rejects(access(path), { code: "ENOENT" });
const responseFor = (page, endpoint, op, confirm) =>
  page.waitForResponse((r) => {
    if (new URL(r.url()).pathname !== "/api/v1/" + endpoint) return false;
    const body = r.request().postDataJSON();
    return (
      body.op === op && (confirm === undefined || confirm === !!body.expected)
    );
  });

try {
  await localBrowser(
    async ({ cwd, home, page, l }) => {
      const path = join(cwd, ".codex/hooks.json");
      const copied = join(cwd, ".codex/hooks/record.sh");
      const marker = join(cwd, "hook-marker");
      const userConfig = join(home, "config.toml");
      const userOriginal = await readFile(userConfig, "utf8");
      const message = page.getByLabel("消息", { exact: true });
      const dialog = page.getByRole("dialog", {
        name: "项目迁移",
        exact: true,
      });
      const button = (name, scope = page) =>
        scope.getByRole("button", { name, exact: true });
      async function migrate(op, label) {
        const response = responseFor(page, "project-import", op);
        await button(label, dialog).click();
        const result = await response;
        assert.equal(result.status(), 200, await result.text());
        return result.json();
      }
      await message.fill("/import");
      await message.press("Enter");
      await dialog.waitFor();
      const scanned = await migrate("scan", "扫描迁移项");
      assert.deepEqual(scanned.notices, []);
      assert.deepEqual(
        scanned.rows
          .filter((r) => r.kind === "HOOKS")
          .map((r) => r.key)
          .sort(),
        ["hook:PreToolUse", "hook:UserPromptSubmit"],
      );
      const hookChoice = dialog
        .locator(".import-choice")
        .filter({ hasText: "UserPromptSubmit" });
      await hookChoice.getByRole("checkbox").check();
      const plan = await migrate("preview", "预览所选迁移项");
      assert.deepEqual(
        plan.rows.map((r) => r.key),
        ["hook:UserPromptSubmit"],
      );
      assert(!JSON.stringify(plan).includes("bash "));
      await dialog
        .locator("summary")
        .filter({ hasText: "UserPromptSubmit" })
        .click();
      await dialog.getByText("hooks/record.sh", { exact: true }).waitFor();
      await dialog
        .getByText("导入不会信任或运行 Hook", { exact: true })
        .waitFor();
      await button("取消预览", dialog).click();
      await missing(path);
      await missing(copied);
      await missing(marker);

      await writeFile(
        userConfig,
        userOriginal +
          "[hooks.state." +
          JSON.stringify(path + ":user_prompt_submit:0:0") +
          "]\n" +
          'trusted_hash = "sha256:' +
          "0".repeat(64) +
          '"\n',
      );
      await migrate("preview", "预览所选迁移项");
      const blocked = await migrate("apply", "确认迁移所选项");
      assert.equal(blocked.rows[0].done, false);
      assert.match(blocked.rows[0].error, /历史 Hook 信任记录/);
      await missing(path);
      await missing(copied);
      await writeFile(
        userConfig,
        userOriginal.replace(
          'trust_level = "trusted"',
          'trust_level = "untrusted"',
        ),
      );
      await migrate("scan", "扫描迁移项");
      await hookChoice.getByRole("checkbox").check();
      await migrate("preview", "预览所选迁移项");
      const rolledBack = await migrate("apply", "确认迁移所选项");
      assert.equal(rolledBack.rows[0].done, false);
      assert.match(rolledBack.rows[0].error, /CLI 未确认/);
      await missing(path);
      await missing(copied);
      await writeFile(userConfig, userOriginal);
      await migrate("scan", "扫描迁移项");
      await hookChoice.getByRole("checkbox").check();
      await migrate("preview", "预览所选迁移项");
      const applied = await migrate("apply", "确认迁移所选项");
      assert.deepEqual(applied.rows, [
        {
          key: "hook:UserPromptSubmit",
          target: ".codex/hooks.json",
          done: true,
        },
      ]);
      await button("打开 Hooks 与扩展", dialog).waitFor();
      const output = await readFile(path, "utf8");
      const json = JSON.parse(output);
      assert.deepEqual(Object.keys(json.hooks), ["UserPromptSubmit"]);
      const nativeCommand = json.hooks.UserPromptSubmit[0].hooks[0].command;
      assert.equal(nativeCommand, "bash '" + copied + "'");
      assert.equal(await readFile(copied, "utf8"), script);
      assert((await stat(copied)).mode & 0o100);
      assert.equal(await readFile(userConfig, "utf8"), userOriginal);
      await missing(marker);

      // Cursor is independently scanned, but must not overwrite an existing target.
      await dialog.getByRole("button", { name: "Cursor", exact: true }).click();
      const cursor = (await migrate("scan", "扫描迁移项")).rows.filter(
        (r) => r.kind === "HOOKS",
      );
      assert.deepEqual(
        cursor.map((r) => [r.key, r.conflict]),
        [["hook:Stop", true]],
      );
      assert.equal(await readFile(path, "utf8"), output);

      const close = () => page.keyboard.press("Escape");
      await close();
      async function turn(prompt) {
        await button("新对话").click();
        await message.fill(prompt);
        await message.press("Enter");
        await l(".scroll")
          .getByText("Answer to " + prompt, { exact: true })
          .waitFor();
        await l(".execution").waitFor({ state: "hidden" });
      }
      async function openHooks() {
        await message.fill("/hooks");
        await message.press("Enter");
        await page.getByRole("dialog", { name: "Hooks 与扩展" }).waitFor();
      }
      await turn("before trust");
      await missing(marker);
      await openHooks();
      const panel = l(".defaultsPanel");
      const row = panel
        .locator("article")
        .filter({ hasText: "userPromptSubmit" });
      await row.getByText("已启用 未信任", { exact: true }).waitFor();
      assert(!(await panel.innerText()).includes(nativeCommand));
      const previewTrust = async () => {
        const pending = responseFor(page, "extensions", "trust", false);
        await button("核对并信任", row).click();
        const result = await pending;
        assert.equal(result.status(), 200, await result.text());
        assert((await result.json()).execution.includes(nativeCommand));
        await panel
          .locator("pre")
          .getByText(nativeCommand, { exact: false })
          .waitFor();
      };
      await previewTrust();
      await button("返回列表", panel).click();
      assert.equal(await readFile(userConfig, "utf8"), userOriginal);
      await previewTrust();
      await writeFile(path, output.replace("bash ", "/bin/bash "));
      let pending = responseFor(page, "extensions", "trust", true);
      await button("确认信任", panel).click();
      assert.equal((await pending).status(), 409);
      assert.equal(await readFile(userConfig, "utf8"), userOriginal);
      await writeFile(path, output);
      await previewTrust();
      pending = responseFor(page, "extensions", "trust", true);
      await button("确认信任", panel).click();
      let result = await pending;
      assert.equal(result.status(), 200, await result.text());
      await row.getByText("已启用 已信任", { exact: true }).waitFor();
      const state = Object.values(
        parse(await readFile(userConfig, "utf8")).hooks.state,
      );
      assert.equal(state.length, 1);
      assert.match(state[0].trusted_hash, /^sha256:[a-f0-9]{64}$/);
      await close();
      await turn("after trust");
      assert.equal(await readFile(marker, "utf8"), "hook ran\n");

      await openHooks();
      await button("撤销信任", row).click();
      pending = responseFor(page, "extensions", "trust", true);
      await button("确认撤销信任", panel).click();
      result = await pending;
      assert.equal(result.status(), 200, await result.text());
      await row.getByText("已启用 未信任", { exact: true }).waitFor();
      assert(
        !Object.hasOwn(
          Object.values(
            parse(await readFile(userConfig, "utf8")).hooks.state,
          )[0],
          "trusted_hash",
        ),
      );
      await close();
      await turn("after revocation");
      assert.equal(await readFile(marker, "utf8"), "hook ran\n");
      assert.equal(requests, 3);

      await unlink(path); // Simulate moving the fixture's original hooks.json aside.
      await message.fill("/import");
      await message.press("Enter");
      await dialog.waitFor();
      await dialog.getByRole("button", { name: "Cursor", exact: true }).click();
      const retry = await migrate("scan", "扫描迁移项");
      assert.equal(
        retry.rows.find((r) => r.key === "hook:Stop").conflict,
        false,
      );
      await dialog
        .locator(".import-choice")
        .filter({ hasText: "项目 Hook · Stop" })
        .getByRole("checkbox")
        .check();
      await migrate("preview", "预览所选迁移项");
      const cursorApply = await migrate("apply", "确认迁移所选项");
      assert.deepEqual(cursorApply.rows, [
        { key: "hook:Stop", target: ".codex/hooks.json", done: true },
      ]);
      assert.deepEqual(
        Object.keys(JSON.parse(await readFile(path, "utf8")).hooks),
        ["Stop"],
      );
      console.log(
        "CLI Hooks: Claude/Cursor import, readback rollback, remembered/stale trust rejected, native untrusted -> trusted -> untrusted; executions 0 -> 1 -> 1",
      );
    },
    async ({ cwd, home }) => {
      await mkdir(join(cwd, ".claude/hooks"), { recursive: true });
      await mkdir(join(cwd, ".cursor"), { recursive: true });
      await writeFile(
        join(cwd, ".claude/settings.json"),
        JSON.stringify({
          env: { FIXTURE_IMPORT_VALUE: "hooks coexist with settings" },
          hooks: {
            UserPromptSubmit: [{ hooks: [{ type: "command", command }] }],
            PreToolUse: [
              {
                matcher: "Bash",
                hooks: [{ type: "command", command: "/bin/true" }],
              },
            ],
          },
        }),
      );
      await writeFile(join(cwd, ".claude/hooks/record.sh"), script, {
        mode: 0o700,
      });
      await writeFile(
        join(cwd, ".cursor/hooks.json"),
        JSON.stringify({
          version: 1,
          hooks: {
            stop: [{ command: "/bin/true" }],
          },
        }),
      );
      await writeFile(
        join(home, "config.toml"),
        [
          'model_provider = "fixture"',
          'model = "gpt-5.4"',
          "[model_providers.fixture]",
          'name = "Loopback"',
          'base_url = "http://127.0.0.1:' + server.address().port + '/v1"',
          'wire_api = "responses"',
          "[projects." + JSON.stringify(cwd) + "]",
          'trust_level = "trusted"',
          "",
        ].join("\n"),
        { mode: 0o600 },
      );
    },
  );
} finally {
  server.close();
  await once(server, "close");
}
