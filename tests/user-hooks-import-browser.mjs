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
import { dirname, join } from "node:path";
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

const shell = 'bash "$HOME/.claude/hooks/record.sh"';
const script = '#!/bin/sh\nprintf "home hook ran\\n" >> home-hook-marker\n';
const missing = (path) => assert.rejects(access(path), { code: "ENOENT" });

try {
  await localBrowser(
    async ({ cwd, home, page, l }) => {
      const target = join(home, "hooks.json");
      const copied = join(home, "hooks/record.sh");
      const marker = join(cwd, "home-hook-marker");
      const projectConfig = join(cwd, ".codex/hooks.json");
      const userConfig = join(home, "config.toml");
      const original = await readFile(userConfig, "utf8");
      const msg = page.getByLabel("消息", { exact: true });
      const dlg = (name) => page.getByRole("dialog", { name, exact: true });
      const user = dlg("用户设置迁移");
      const extensions = dlg("Hooks 与扩展");
      const button = (name, scope = user) =>
        scope.getByRole("button", { name, exact: true });
      const row = (title) =>
        user
          .locator(".import-choice")
          .filter({ has: page.getByText(title, { exact: true }) })
          .getByRole("checkbox");
      const response = (endpoint, op, confirm) =>
        page.waitForResponse((r) => {
          const body = r.request().postDataJSON();
          return (
            new URL(r.url()).pathname === "/api/v1/" + endpoint &&
            body?.op === op &&
            (confirm === undefined || !!body.expected === confirm)
          );
        });
      async function act(endpoint, op, action, status = 200, confirm) {
        const pending = response(endpoint, op, confirm);
        await action.click();
        const result = await pending;
        assert.equal(result.status(), status, await result.text());
        return {
          data: await result.json(),
          request: result.request().postDataJSON(),
        };
      }
      const migrate = async (op, name) =>
        (await act("user-settings-import", op, button(name))).data;
      const scan = () => migrate("scan", "扫描迁移项");
      const preview = () => migrate("preview", "预览所选迁移项");
      const apply = () => migrate("apply", "确认迁移所选项");
      const close = () => page.keyboard.press("Escape");
      async function openImport() {
        await msg.fill("/import");
        await msg.press("Enter");
        await dlg("项目迁移")
          .getByRole("button", { name: "用户设置迁移", exact: true })
          .click();
        await user.waitFor();
      }
      async function openHooks() {
        await msg.fill("/hooks");
        await msg.press("Enter");
        await extensions.waitFor();
        await button("全局", extensions).click();
      }
      async function turn(prompt) {
        await button("新对话", page).click();
        await msg.fill(prompt);
        await msg.press("Enter");
        await l(".scroll")
          .getByText("Answer to " + prompt, { exact: true })
          .waitFor();
        await l(".execution").waitFor({ state: "hidden" });
      }
      const label = "用户 Hook · UserPromptSubmit";
      await openImport();
      assert.deepEqual((await scan()).rows.map((r) => r.key).sort(), [
        "hook:Stop",
        "hook:UserPromptSubmit",
      ]);
      await row(label).check();
      const previewed = await preview();
      assert.deepEqual(
        previewed.rows.map((r) => [r.key, r.target]),
        [["hook:UserPromptSubmit", target]],
      );
      assert(!JSON.stringify(previewed).includes("bash "));
      await button("取消预览").click();
      await missing(target);
      await missing(copied);
      await missing(marker);

      const remembered =
        original +
        "[hooks.state." +
        JSON.stringify(target + ":user_prompt_submit:0:0") +
        "]\n" +
        'trusted_hash = "sha256:' +
        "0".repeat(64) +
        '"\n';
      await writeFile(userConfig, remembered);
      await preview();
      const denied = await apply();
      assert.equal(denied.rows[0].done, false);
      assert.match(denied.rows[0].error, /历史 Hook 信任记录/);
      assert.equal(await readFile(userConfig, "utf8"), remembered);
      await missing(target);
      await missing(copied);
      await writeFile(userConfig, original);
      await scan();
      await row(label).check();
      await preview();
      assert.deepEqual((await apply()).rows, [
        { key: "hook:UserPromptSubmit", target, done: true },
      ]);
      await button("打开 Hooks 与扩展").waitFor();
      const written = await readFile(target, "utf8");
      const hooks = JSON.parse(written).hooks;
      assert.deepEqual(Object.keys(hooks), ["UserPromptSubmit"]);
      const command = "bash '" + copied + "'";
      assert.equal(hooks.UserPromptSubmit[0].hooks[0].command, command);
      assert.equal(await readFile(copied, "utf8"), script);
      assert((await stat(copied)).mode & 0o100);
      assert.equal(await readFile(userConfig, "utf8"), original);
      await missing(projectConfig);
      await missing(marker);

      await close();
      await turn("before user trust");
      await missing(marker);
      await openHooks();
      const entry = extensions
        .locator("article")
        .filter({ hasText: "userPromptSubmit" });
      await entry.getByText("已启用 未信任", { exact: true }).waitFor();
      assert(!(await extensions.innerText()).includes(command));
      const review = async (name = "核对并信任") => {
        const received = await act(
          "extensions",
          "trust",
          button(name, entry),
          200,
          false,
        );
        assert(!Object.hasOwn(received.request, "cwd"));
        assert(received.data.execution.includes(command));
        await extensions
          .getByText("这是用户级 Hook，信任更改适用于使用此配置的所有项目", {
            exact: true,
          })
          .waitFor();
      };
      await review();
      // Each external edit invalidates the previous Hook identity. Wait for
      // the conflict readback before changing it again, including on preview.
      const rejectStale = async (action, confirm) => {
        const readback = response("extensions", "read");
        const { data } = await act("extensions", "trust", action, 409, confirm);
        assert.equal(data.issue.code, "integration.hookChanged");
        assert.equal((await readback).status(), 200);
        assert.equal(await readFile(userConfig, "utf8"), original);
      };
      await writeFile(target, written.replace("bash ", "/bin/bash "));
      await rejectStale(button("确认信任", extensions), true);
      await writeFile(target, written);
      await rejectStale(button("核对并信任", entry), false);
      await review();
      await act(
        "extensions",
        "trust",
        button("确认信任", extensions),
        200,
        true,
      );
      await entry.getByText("已启用 已信任", { exact: true }).waitFor();
      const trusted = Object.entries(
        parse(await readFile(userConfig, "utf8")).hooks.state,
      );
      assert.equal(trusted.length, 1);
      assert(trusted[0][0].startsWith(target + ":"));
      assert.match(trusted[0][1].trusted_hash, /^sha256:[a-f0-9]{64}$/);
      await close();
      await turn("after user trust");
      assert.equal(await readFile(marker, "utf8"), "home hook ran\n");

      await openHooks();
      await review("撤销信任");
      await act(
        "extensions",
        "trust",
        button("确认撤销信任", extensions),
        200,
        true,
      );
      await entry.getByText("已启用 未信任", { exact: true }).waitFor();
      await close();
      await turn("after user revocation");
      assert.equal(await readFile(marker, "utf8"), "home hook ran\n");
      assert.equal(requests, 3);

      await openImport();
      await user.getByRole("button", { name: "Cursor", exact: true }).click();
      assert.deepEqual(
        (await scan()).rows.map((r) => [r.key, r.conflict]),
        [["hook:Stop", true]],
      );
      assert.equal(await readFile(target, "utf8"), written);
      await unlink(target);
      assert.deepEqual(
        (await scan()).rows.map((r) => [r.key, r.conflict]),
        [["hook:Stop", false]],
      );
      await row("用户 Hook · Stop").check();
      await preview();
      assert.deepEqual((await apply()).rows, [
        { key: "hook:Stop", target, done: true },
      ]);
      assert.deepEqual(
        Object.keys(JSON.parse(await readFile(target, "utf8")).hooks),
        ["Stop"],
      );
      assert.equal(await readFile(copied, "utf8"), script);
      await missing(projectConfig);
      console.log(
        "CLI user Hooks: Claude/Cursor import, user-scope trust and revocation, remembered/stale trust rejected, executions 0 -> 1 -> 1",
      );
    },
    async ({ cwd, home }) => {
      const root = dirname(home);
      await mkdir(join(root, ".claude/hooks"), {
        recursive: true,
        mode: 0o700,
      });
      await mkdir(join(root, ".cursor"), { mode: 0o700 });
      await writeFile(
        join(root, ".claude/settings.json"),
        JSON.stringify({
          hooks: {
            UserPromptSubmit: [
              { hooks: [{ type: "command", command: shell }] },
            ],
            Stop: [{ hooks: [{ type: "command", command: "/bin/true" }] }],
          },
        }),
        { mode: 0o600 },
      );
      await writeFile(join(root, ".claude/hooks/record.sh"), script, {
        mode: 0o700,
      });
      await writeFile(
        join(root, ".cursor/hooks.json"),
        JSON.stringify({
          version: 1,
          hooks: { stop: [{ command: "/bin/true" }] },
        }),
        { mode: 0o600 },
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
