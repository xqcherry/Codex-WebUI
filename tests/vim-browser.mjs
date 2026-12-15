import assert from "node:assert/strict";
import { once } from "node:events";
import { createServer } from "node:http";
import { appendFile, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { parse } from "smol-toml";
import { localBrowser } from "./local-browser.mjs";

const modelInputs = [];
const server = createServer(async (req, res) => {
  if (req.method !== "POST" || req.url !== "/v1/responses")
    return res.writeHead(404).end();
  const body = JSON.parse(Buffer.concat(await Array.fromAsync(req)).toString());
  modelInputs.push(
    body.input.filter((row) => row.role === "user").at(-1)?.content[0]?.text,
  );
  const id = "vim-fixture";
  res.writeHead(200, { "Content-Type": "text/event-stream" });
  for (const event of [
    { type: "response.created", response: { id } },
    {
      type: "response.output_item.done",
      output_index: 0,
      item: {
        type: "message",
        role: "assistant",
        id: "reply",
        status: "completed",
        content: [{ type: "output_text", text: "Vim fixture reply" }],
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
    async ({ page, l, home }) => {
      const box = page.getByLabel("消息", { exact: true });
      const cfg = join(home, "config.toml");
      const config = async () => parse(await readFile(cfg, "utf8")).tui;
      const inputMode = (mode) =>
        box.and(l('[data-vim-mode="' + mode + '"]')).waitFor();
      const off = () => box.and(l("textarea:not([data-vim-mode])")).waitFor();
      const keys = async (...keys) => {
        for (const key of keys) await box.press(key);
      };
      const expectText = async (value) =>
        assert.equal(await box.inputValue(), value);
      const command = async () => {
        await page.keyboard.press("Control+k");
        await page.getByLabel("搜索对话与命令", { exact: true }).fill(">vim");
        await l(".commands button")
          .filter({ hasText: "切换 Vim 模式" })
          .click();
      };
      const settings = async () => {
        await page.getByRole("button", { name: /^设置/ }).first().click();
        await page
          .getByRole("button", { name: "外观与交互", exact: true })
          .click();
        await page
          .getByRole("button", { name: "Vim 输入模式", exact: true })
          .click();
      };
      const pref = page.getByRole("checkbox", {
        name: "默认启用 Vim 模式",
        exact: true,
      });
      const save = page.getByRole("button", {
        name: "保存 Vim 默认设置",
        exact: true,
      });

      await box.fill("one two three");
      await command();
      await inputMode("normal");
      await expectText("one two three");
      await keys("0", "2", "d", "w");
      await expectText("three");
      await keys("u");
      await expectText("one two three");
      await keys("Control+r");
      await expectText("three");
      await keys("0", "s");
      await inputMode("insert");
      await page.keyboard.insertText("T");
      await keys("Escape");
      await inputMode("normal");
      await expectText("Three");
      await keys("/");
      const search = page.getByRole("searchbox", {
        name: "Vim 草稿搜索",
        exact: true,
      });
      await search.fill("ee");
      await search.press("Enter");
      await search.waitFor({ state: "hidden" });
      assert.equal(await box.evaluate((el) => el.selectionStart), 3);
      await expectText("Three");
      assert.deepEqual(modelInputs, []);

      // Using the command centre does not consume a draft in either direction.
      await command();
      await off();
      await expectText("Three");
      await box.fill("/vim");
      await box.press("Enter");
      await inputMode("normal");
      await expectText("");
      await keys("/");
      await box.pressSequentially("vim");
      await box.press("Enter");
      await off();
      await expectText("");
      assert.equal((await config()).vim_mode_default, false);

      await settings();
      await pref.check();
      await appendFile(cfg, "\n# External Vim configuration edit\n");
      await save.click();
      await page
        .getByRole("alert")
        .getByText("Vim 默认设置已变化，请重新读取")
        .waitFor();
      assert.equal((await config()).vim_mode_default, false);
      await page
        .getByRole("button", { name: "刷新 Vim 默认设置", exact: true })
        .click();
      await pref.check();
      await save.click();
      await page
        .getByRole("status")
        .getByText("Vim 默认设置已保存并核对")
        .waitFor();
      assert.equal((await config()).vim_mode_default, true);
      assert.deepEqual((await config()).terminal_title, ["app-name"]);
      await page.keyboard.press("Escape");
      await off();

      await page.reload();
      await page
        .getByRole("button", { name: "新建项目对话", exact: true })
        .click();
      await inputMode("insert");
      await box.focus();
      const cdp = await page.context().newCDPSession(page);
      await cdp.send("Input.imeSetComposition", {
        text: "中文",
        selectionStart: 2,
        selectionEnd: 2,
      });
      await box.dispatchEvent("keydown", {
        key: "Enter",
        isComposing: true,
        bubbles: true,
      });
      assert.deepEqual(modelInputs, []);
      await cdp.send("Input.insertText", { text: "中文" });
      await cdp.detach();
      await expectText("中文");
      await keys("Escape", "A");
      await page.keyboard.insertText("  draft");
      await keys("Escape");
      await inputMode("normal");
      await keys("Enter");
      await l(".scroll")
        .getByText("Vim fixture reply", { exact: true })
        .waitFor();
      assert.deepEqual(modelInputs, ["中文  draft"]);
      console.log(
        "CLI /vim: tab-only toggle, modal editing and search, native default write and reload, composition and exact submission OK",
      );
    },
    async ({ home }) => {
      await writeFile(
        join(home, "config.toml"),
        [
          'model_provider = "fixture"',
          'model = "gpt-5.4"',
          "[model_providers.fixture]",
          'name = "Loopback"',
          'base_url = "http://127.0.0.1:' + server.address().port + '/v1"',
          'wire_api = "responses"',
          "[tui]",
          "vim_mode_default = false",
          'terminal_title = ["app-name"]',
          "",
        ].join("\n"),
        { mode: 0o600 },
      );
    },
  );
} finally {
  server.closeAllConnections();
  server.close();
}
