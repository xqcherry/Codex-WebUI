import assert from "node:assert/strict";
import { appendFile, readFile, writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import { once } from "node:events";
import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { parse } from "smol-toml";
import { localBrowser } from "./local-browser.mjs";
import { pickChoice } from "./choice-menu.mjs";

let calls = 0;
const title = "Picker fixture session";
const reply = "Picker fixture history";
const server = createServer(async (req, res) => {
  if (req.method !== "POST" || req.url !== "/v1/responses")
    return res.writeHead(404).end();
  for await (const _ of req) {
  }
  const id = "picker_response_" + ++calls;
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
        content: [{ type: "output_text", text: reply }],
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
    async ({ page, l, home, restart }) => {
      const config = join(home, "config.toml");
      const box = page.getByLabel("消息", { exact: true });
      const settings = page.getByRole("region", {
        name: "会话列表布局",
        exact: true,
      });
      const btn = (name, scope = page) =>
        scope.getByRole("button", { name, exact: true });
      const field = btn("会话列表布局", settings);
      const row = l(".finderThread").filter({ hasText: title });
      const command = async (text) => {
        await box.fill(text);
        await box.press("Enter");
      };
      const open = async () => {
        await command("/config");
        await btn("外观与交互").click();
        await btn("会话列表布局").click();
        await field.waitFor();
      };
      const choose = (key) => pickChoice(page, field, { key });
      const save = async () => {
        await btn("保存会话布局", settings).click();
        await settings
          .getByRole("status")
          .filter({ hasText: "会话布局已保存并核对" })
          .waitFor();
      };
      const close = async () => {
        await page.keyboard.press("Escape");
        await settings.waitFor({ state: "hidden" });
      };
      const read = async () => parse(await readFile(config, "utf8"));

      await command(title);
      await l(".scroll article").getByText(reply, { exact: true }).waitFor();
      await l(".execution").waitFor({ state: "hidden" });
      await command("/new");
      await open();
      await settings
        .getByText("CLI 全局实际值：紧凑布局", { exact: true })
        .waitFor();
      await choose("comfortable");
      await appendFile(config, "\n# outside edit\n");
      await btn("保存会话布局", settings).click();
      await settings
        .getByRole("alert")
        .getByText("会话布局配置已变化，请核对当前设置")
        .waitFor();
      assert.equal((await read()).tui.session_picker_view, undefined);
      await btn("保留草稿并使用最新基线", settings).click();
      assert.match(await field.innerText(), /宽松布局/);
      await save();
      assert.equal((await read()).tui.session_picker_view, "comfortable");
      assert.equal((await read()).tui.vim_mode_default, false);
      await close();

      await command("/resume " + title);
      await l('.finder[data-layout="comfortable"]').waitFor();
      await row.waitFor();
      assert.equal(
        await row.evaluate((el) => getComputedStyle(el).display),
        "block",
      );
      const search = page.getByRole("searchbox", { name: "搜索对话与命令" });
      await search.press("ArrowDown");
      await page.keyboard.press("Enter");
      await l(".scroll article").getByText(reply, { exact: true }).waitFor();
      assert.equal(calls, 1, "resuming history must not send a new turn");

      await restart();
      await command("/resume " + title);
      await l('.finder[data-layout="comfortable"]').waitFor();
      await row.waitFor();
      await page
        .getByRole("dialog", { name: "搜索", exact: true })
        .getByTitle("关闭")
        .click();
      await l(".finder").waitFor({ state: "hidden" });

      // External change to the CLI config is picked up on the next open, without a BFF restart.
      const previous = await readFile(config, "utf8");
      assert.match(previous, /session_picker_view\s*=\s*"comfortable"/);
      await writeFile(
        config,
        previous.replace(
          /session_picker_view\s*=\s*"comfortable"/,
          'session_picker_view = "dense"',
        ),
      );
      const reading = page.waitForResponse((r) =>
        r.url().endsWith("/api/v1/session-picker"),
      );
      await command("/resume " + title);
      const result = await reading;
      const native = await result.json();
      assert.equal(result.status(), 200, JSON.stringify(native));
      assert.equal(native.effective, "dense");
      await l('.finder[data-layout="dense"]').waitFor();
      await row.waitFor();
      assert.equal(
        await row.evaluate((el) => getComputedStyle(el).display),
        "grid",
      );
      await page
        .getByRole("dialog", { name: "搜索", exact: true })
        .getByTitle("关闭")
        .click();

      await open();
      await settings
        .getByText("CLI 全局实际值：紧凑布局", { exact: true })
        .waitFor();
      await choose("inherit");
      await save();
      assert.equal((await read()).tui.session_picker_view, undefined);
      assert.equal((await read()).tui.vim_mode_default, false);
      assert.match(await readFile(config, "utf8"), /# outside edit/);
      assert.equal(calls, 1);
      await close();

      // Two native sessions, then update the older one after the newer session.
      await l("nav .folder")
        .filter({ has: page.locator('button[aria-description="~/project"]') })
        .getByTitle("新建项目对话")
        .click();
      const secondTitle = "Picker fixture second session";
      await command(secondTitle);
      await l(".scroll article").getByText(reply, { exact: true }).waitFor();
      await l(".execution").waitFor({ state: "hidden" });
      await delay(1100); // Native update timestamps have whole-second precision.
      await command("/resume");
      await row.click();
      await command("Follow up in the older session");
      await l(".scroll article")
        .getByText(reply, { exact: true })
        .nth(1)
        .waitFor();
      await l(".execution").waitFor({ state: "hidden" });
      assert.equal(calls, 3);
      const firstResult = l(".finderThread").first();
      const list = (sortKey) =>
        page.waitForResponse(
          (res) =>
            res.url().endsWith("/api/v1/list") &&
            res.request().postDataJSON()?.sortKey === sortKey,
        );
      const order = async (request, first) => {
        const response = await request;
        assert.equal(response.status(), 200);
        const { items } = await response.json();
        assert.equal(items.length, 2);
        assert.equal(items[0].preview, first);
        await firstResult.filter({ hasText: first }).waitFor();
      };
      const updated = list("updated_at");
      await command("/resume");
      await order(updated, title);
      const sort = btn("对话排序");
      const created = list("created_at");
      await pickChoice(page, sort, { key: "created_at" });
      await order(created, secondTitle);
      const again = list("updated_at");
      await pickChoice(page, sort, { key: "updated_at" });
      await order(again, title);
      const beforeRecent = list("created_at");
      await pickChoice(page, sort, { key: "created_at" });
      await order(beforeRecent, secondTitle);
      const recent = list("updated_at");
      await pickChoice(page, btn("状态筛选"), { key: "recent" });
      await order(recent, title);
      assert(await sort.isDisabled());
      await pickChoice(page, btn("状态筛选"), { key: "all" });
      await firstResult.filter({ hasText: secondTitle }).waitFor();

      // Send one expired cursor to the real BFF, then recover via the UI.
      await page.route(
        "**/api/v1/list",
        (route) => {
          const params = route.request().postDataJSON();
          return route.continue({
            postData: JSON.stringify({ ...params, cursor: "expired-fixture" }),
          });
        },
        { times: 1 },
      );
      const expired = page.waitForResponse(
        (r) => r.url().endsWith("/list") && r.status() === 409,
      );
      const recovered = page.waitForResponse(
        (r) =>
          r.url().endsWith("/list") &&
          r.ok() &&
          r.request().postDataJSON().query === "Picker fixture",
      );
      await search.fill("Picker fixture");
      assert.equal(
        (await (await expired).json()).issue.code,
        "thread.listChanged",
      );
      await order(recovered, secondTitle);
      assert.equal(calls, 3, "sorting must not trigger a model turn");
      console.log(
        "Native session sort: creation vs updated time after an older thread is updated, recent-open order, stale cursor recovery and no new turn OK",
      );
      console.log(
        "Native session picker: default, stale save, comfortable, keyboard resume without new turn, restart, external dense and inherited reset OK",
      );
    },
    async ({ cwd, home }) => {
      await writeFile(
        join(home, "config.toml"),
        `model = "gpt-6.3-astra"
model_provider = "fixture"
[tui]
vim_mode_default = false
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
  await new Promise((resolve) => server.close(resolve));
}
