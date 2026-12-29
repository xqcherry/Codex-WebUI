import { pickChoice } from "./choice-menu.mjs";
// Real CLI status-line configuration and native usage in an isolated HOME.
import assert from "node:assert/strict";
import { once } from "node:events";
import { createServer } from "node:http";
import { appendFile, readFile, writeFile } from "node:fs/promises";
import { execFileSync } from "node:child_process";
import { parse } from "smol-toml";
import { join } from "node:path";
import { localBrowser } from "./local-browser.mjs";

const primary = "Status line fixture";
let seq = 0;
const server = createServer(async (q, r) => {
  if (q.method !== "POST" || q.url !== "/v1/responses")
    return r.writeHead(404).end();
  const body = JSON.parse(Buffer.concat(await Array.fromAsync(q)).toString());
  const input = body.input.filter((v) => v.role === "user").at(-1)
    ?.content?.[0]?.text;
  const id = "status_fixture_" + ++seq;
  const item = {
    type: "message",
    role: "assistant",
    id: "msg_" + id,
    status: "completed",
    content: [{ type: "output_text", text: "Answer: " + input }],
  };
  r.writeHead(200, { "Content-Type": "text/event-stream" });
  for (const event of [
    { type: "response.created", response: { id } },
    {
      type: "response.output_item.done",
      output_index: 0,
      item,
    },
    {
      type: "response.completed",
      response: {
        id,
        status: "completed",
        usage: {
          input_tokens: 120,
          output_tokens: 40,
          total_tokens: 160,
          input_tokens_details: { cached_tokens: 10 },
          output_tokens_details: { reasoning_tokens: 0 },
        },
      },
    },
  ])
    r.write("data: " + JSON.stringify(event) + "\n\n");
  r.end();
}).listen(0, "127.0.0.1");
await once(server, "listening");
try {
  await localBrowser(
    async ({ page, l, home, cwd }) => {
      const cfg = join(home, "config.toml");
      execFileSync("git", ["init", "-q", "-b", "status-fixture-branch", cwd], {
        env: { HOME: join(cwd, ".."), PATH: process.env.PATH },
      });
      const msg = page.getByLabel("消息", { exact: true });
      const panel = l(".titleEditor");
      const status = l("main").getByRole("list", {
        name: "CLI 状态栏",
        exact: true,
      });
      const btn = (name, scope = panel) =>
        scope.getByRole("button", { name, exact: true });
      const slash = async (arg) => {
        await msg.fill("/statusline" + (arg ? " " + arg : ""));
        await msg.press("Enter");
      };
      const select = page.getByRole("button", {
        name: "添加状态栏字段",
        exact: true,
      });
      const readDoc = async () => parse(await readFile(cfg, "utf8"));
      const save = async (code = 200) => {
        const [response] = await Promise.all([
          page.waitForResponse(
            (r) =>
              new URL(r.url()).pathname === "/api/v1/status-line" &&
              r.request().method() === "POST" &&
              r.request().postDataJSON()?.op === "save",
          ),
          btn("保存状态栏").click(),
        ]);
        assert.equal(response.status(), code, await response.text());
        return response.json();
      };
      const fields = () =>
        status
          .locator("li")
          .evaluateAll((els) => els.map((el) => el.getAttribute("data-field")));
      const field = (name) => status.locator('[data-field="' + name + '"]');

      await field("project-name")
        .getByText("project", { exact: true })
        .waitFor();
      assert.deepEqual(await fields(), ["project-name", "model"]);
      assert.equal(await status.getAttribute("data-colors"), null);
      const fileBefore = await readFile(cfg, "utf8");
      // Adding the branch field must revalidate the switcher's cached
      // value, even if the initial lookup completed before git init.
      const branchRead = page.waitForResponse((r) =>
        r.url().endsWith("/title-branch") && r.ok(),
      );
      await slash("model-name git-branch --colors");
      await branchRead;
      await field("git-branch")
        .getByText("status-fixture-branch", { exact: true })
        .waitFor();
      assert.deepEqual(await fields(), ["model", "git-branch"]);
      assert.equal(await status.getAttribute("data-colors"), "true");
      await slash("--no-colors");
      await l("main .native-statusline:not([data-colors])").waitFor();
      assert.deepEqual(await fields(), ["model", "git-branch"]);
      await slash("--clear");
      await status.waitFor({ state: "hidden" });
      await msg.waitFor();
      await slash("--clear model");
      await page.getByText("状态栏字段或参数无效", { exact: true }).waitFor();
      assert.equal(await readFile(cfg, "utf8"), fileBefore);

      await slash();
      await panel.waitFor();
      await pickChoice(page, select, { key: "git-branch" });
      await btn("上移 Git 分支").click();
      await pickChoice(page, select, { key: "total-output-tokens" });
      await page
        .getByRole("checkbox", { name: "使用主题颜色", exact: true })
        .check();
      await panel
        .getByRole("list", { name: "状态栏预览" })
        .getByText("status-fixture-branch", { exact: true })
        .waitFor();
      await status.waitFor({ state: "hidden" });
      const saved = await save();
      assert.deepEqual(saved.fields, [
        "project-name",
        "git-branch",
        "model",
        "total-output-tokens",
      ]);
      assert.equal(saved.colors, true);
      await panel.getByText("状态栏已保存并核对").waitFor();
      await page.keyboard.press("Escape");
      await field("git-branch")
        .getByText("status-fixture-branch", { exact: true })
        .waitFor();
      assert.equal(await field("total-output-tokens").count(), 0);
      const doc = await readDoc();
      assert.deepEqual(doc.tui.status_line, saved.fields);
      assert.equal(doc.tui.status_line_use_colors, true);
      assert.deepEqual(doc.tui.terminal_title, ["app-name"]);
      assert.equal(doc.tui.presets[0].input, "retained preset");

      await msg.fill(primary);
      await msg.press("Enter");
      await l(".scroll")
        .getByText("Answer: " + primary, { exact: true })
        .waitFor();
      await field("total-output-tokens")
        .getByText("40", { exact: true })
        .waitFor();
      await l(".execution").waitFor({ state: "hidden" });

      await page.getByRole("button", { name: /^设置/ }).first().click();
      await btn("通知与桌面", page).click();
      await btn("CLI 状态栏", page).click();
      await page
        .getByRole("checkbox", { name: "使用主题颜色", exact: true })
        .uncheck();
      await appendFile(cfg, "\n# concurrent CLI configuration edit\n");
      const stale = await save(409);
      assert.equal(stale.issue.code, "config.statusChanged");
      assert.equal((await readDoc()).tui.status_line_use_colors, true);
      await btn("保留草稿并使用最新基线").click();
      assert.equal(
        await page
          .getByRole("checkbox", { name: "使用主题颜色", exact: true })
          .isChecked(),
        false,
      );
      const colorOnly = await save();
      assert.deepEqual(colorOnly.fields, saved.fields);
      assert.equal(colorOnly.colors, false);
      await panel.getByText("状态栏已保存并核对").waitFor();
      await page.reload();
      const project = page.getByRole("button", {
        name: "project",
        exact: true,
      });
      if ((await project.getAttribute("aria-expanded")) !== "true")
        await project.click();
      await l("aside button.thread")
        .and(page.getByTitle(primary, { exact: true }))
        .click();
      await field("git-branch")
        .getByText("status-fixture-branch", { exact: true })
        .waitFor();
      assert.equal(await status.getAttribute("data-colors"), null);
      assert.deepEqual((await readDoc()).tui.status_line, saved.fields);
      console.log(
        "CLI /statusline: native aliases and order, live Git and token data, temporary flags and clear, native colors, stale guard, and reload OK",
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
          'status_line = ["project-root", "model-name"]',
          "status_line_use_colors = false",
          'terminal_title = ["app-name"]',
          "[tui.presets.0]",
          'input = "retained preset"',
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
