import { pickChoice } from "./choice-menu.mjs";
// Real CLI title configuration and Chromium document title in an isolated HOME.
import assert from "node:assert/strict";
import { once } from "node:events";
import { createServer } from "node:http";
import { appendFile, readFile, writeFile } from "node:fs/promises";
import { execFileSync } from "node:child_process";
import { parse } from "smol-toml";
import { join } from "node:path";
import { localBrowser } from "./local-browser.mjs";

const primary = "Window title fixture";
let seq = 0;
const server = createServer(async (q, r) => {
  if (q.method !== "POST" || q.url !== "/v1/responses")
    return r.writeHead(404).end();
  const body = JSON.parse(Buffer.concat(await Array.fromAsync(q)).toString());
  const input = body.input.filter((v) => v.role === "user").at(-1)
    ?.content?.[0]?.text;
  const id = "title_fixture_" + ++seq;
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
    { type: "response.completed", response: { id, status: "completed" } },
  ])
    r.write("data: " + JSON.stringify(event) + "\n\n");
  r.end();
}).listen(0, "127.0.0.1");
await once(server, "listening");
try {
  await localBrowser(
    async ({ page, l, home, cwd }) => {
      const cfg = join(home, "config.toml");
      execFileSync("git", ["init", "-q", "-b", "title-fixture-branch", cwd], {
        env: { HOME: join(cwd, ".."), PATH: process.env.PATH },
      });
      const msg = page.getByLabel("消息", { exact: true });
      const panel = l(".titleEditor");
      const btn = (name, scope = panel) =>
        scope.getByRole("button", { name, exact: true });
      const title = async (text) =>
        page.waitForFunction((value) => document.title === value, text);
      const slash = async (arg) => {
        await msg.fill("/title" + (arg ? " " + arg : ""));
        await msg.press("Enter");
      };
      const select = page.getByRole("button", {
        name: "添加标题字段",
        exact: true,
      });
      const readDoc = async () => parse(await readFile(cfg, "utf8"));
      const save = async (code = 200) => {
        const [response] = await Promise.all([
          page.waitForResponse(
            (r) =>
              new URL(r.url()).pathname === "/api/v1/window-title" &&
              r.request().method() === "POST" &&
              r.request().postDataJSON()?.op === "save",
          ),
          btn("保存标题字段").click(),
        ]);
        assert.equal(response.status(), code, await response.text());
        return response.json();
      };

      await title("Codex | project");
      const before = await readFile(cfg, "utf8");
      await slash("project app-name");
      await title("project | Codex");
      await slash("--clear");
      await title("Codex · Local");
      await slash("app-name --clear");
      await page.getByText("标题字段无效", { exact: true }).waitFor();
      assert.equal(await readFile(cfg, "utf8"), before);

      await slash();
      await panel.waitFor();
      await pickChoice(page, select, { key: "git-branch" });
      await select.click();
      assert.equal(
        await panel.locator('[data-choice-value="git-branch"]').count(),
        0,
      );
      await page.keyboard.press("Escape");
      await btn("上移 Git 分支").click();
      await btn("上移 Git 分支").click();
      await pickChoice(page, select, { key: "model" });
      await page
        .getByLabel("标题预览")
        .getByText(/title-fixture-branch/)
        .waitFor();
      assert.equal(await page.title(), "Codex · Local");
      const saved = await save();
      assert.deepEqual(saved.fields, [
        "git-branch",
        "app-name",
        "project-name",
        "model",
      ]);
      await panel.getByText("标题字段已保存并核对").waitFor();
      await page.waitForFunction(() =>
        document.title.startsWith("title-fixture-branch | Codex | project | "),
      );
      const doc = await readDoc();
      assert.deepEqual(doc.tui.terminal_title, saved.fields);
      assert.equal(doc.tui.presets[0].input, "retained preset");
      await page.keyboard.press("Escape");

      await msg.fill(primary);
      await msg.press("Enter");
      await l(".scroll")
        .getByText("Answer: " + primary, { exact: true })
        .waitFor();
      await l(".execution").waitFor({ state: "hidden" });
      await msg.fill("/rename Title fixture conversation");
      await msg.press("Enter");
      await page
        .getByTitle("Title fixture conversation", { exact: true })
        .first()
        .waitFor();
      await slash("thread-name project-name");
      await title("Title fixture conversation | project");
      assert.deepEqual((await readDoc()).tui.terminal_title, saved.fields);
      await slash();
      await btn("使用已保存的标题设置").click();
      await page.waitForFunction(() =>
        document.title.startsWith("title-fixture-branch | Codex | project | "),
      );
      await page.keyboard.press("Escape");

      await page.getByRole("button", { name: /^设置/ }).first().click();
      await btn("通知与桌面", page).click();
      await btn("窗口标题", page).click();
      await pickChoice(page, select, { key: "thread-name" });
      await appendFile(cfg, "\n# concurrent CLI configuration edit\n");
      const stale = await save(409);
      assert.equal(stale.issue.code, "config.titleChanged");
      assert.deepEqual((await readDoc()).tui.terminal_title, saved.fields);
      await page.locator('[data-field="thread-name"]').first().waitFor();
      await btn("放弃草稿并采用当前值").click();
      await page
        .getByRole("list", { name: "已选标题字段" })
        .locator('[data-field="git-branch"]')
        .waitFor();
      await btn("返回设置").click();
      await page.keyboard.press("Escape");

      await page.reload();
      const project = l("aside").getByRole("button", {
        name: "project",
        exact: true,
      });
      if ((await project.getAttribute("aria-expanded")) !== "true")
        await project.click();
      await l("aside button.thread")
        .and(page.getByTitle("Title fixture conversation", { exact: true }))
        .click();
      await page.waitForFunction(() =>
        document.title.startsWith("title-fixture-branch | Codex | project | "),
      );
      await l(".scroll")
        .getByText("Answer: " + primary, { exact: true })
        .waitFor();
      const count = seq;
      await msg.fill("/new");
      await msg.press("Enter");
      await l(".welcome .editor").waitFor();
      assert.equal(seq, count);
      await msg.fill("New conversation");
      await msg.press("Enter");
      await l(".scroll")
        .getByText("Answer: New conversation", { exact: true })
        .waitFor();
      assert.equal(
        await l(".scroll")
          .getByText("Answer: " + primary, { exact: true })
          .count(),
        0,
      );
      console.log(
        "CLI /title: aliases, Git branch preview, ordered native config, temporary and clear, renamed thread display, stale save, and reload OK",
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
          'terminal_title = ["app-name", "project"]',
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
