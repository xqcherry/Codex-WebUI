import assert from "node:assert/strict";
import { once } from "node:events";
import { createServer } from "node:http";
import {
  appendFile,
  mkdir,
  readFile,
  symlink,
  writeFile,
} from "node:fs/promises";
import { join } from "node:path";
import { parse } from "smol-toml";
import { localBrowser } from "./local-browser.mjs";

const custom = `<?xml version="1.0"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict><key>name</key><string>Fixture colors</string><key>settings</key><array>
<dict><key>settings</key><dict><key>foreground</key><string>#f4eeee</string><key>background</key><string>#291b38</string></dict></dict>
<dict><key>scope</key><string>keyword, storage.type</string><key>settings</key><dict><key>foreground</key><string>#abcdef</string></dict></dict>
</array></dict></plist>`;
let requests = 0;
const server = createServer(async (req, res) => {
  if (req.method !== "POST" || req.url !== "/v1/responses")
    return res.writeHead(404).end();
  await Array.fromAsync(req);
  requests++;
  const id = "theme-fixture";
  res.writeHead(200, { "Content-Type": "text/event-stream" });
  const text = [
    "Theme sample",
    "",
    "\x60\x60\x60typescript",
    "const name = 'theme';",
    "\x60\x60\x60",
  ].join("\n");
  for (const event of [
    { type: "response.created", response: { id } },
    {
      type: "response.output_item.done",
      output_index: 0,
      item: {
        type: "message",
        role: "assistant",
        id: "theme-output",
        status: "completed",
        content: [{ type: "output_text", text }],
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
      const cfg = join(home, "config.toml");
      const bytes = () => readFile(cfg, "utf8");
      const config = async () => parse(await bytes()).tui;
      const select = page.getByRole("listbox", {
        name: "选择语法主题",
        exact: true,
      });
      const panel = l(".syntaxThemePicker");
      const example = panel.locator(".source");
      const source = l("main .scroll .source").first();
      const btn = (name, root = panel) =>
        root.getByRole("button", { name, exact: true });
      const box = page.getByLabel("消息", { exact: true });
      const open = async () => {
        await box.fill("/theme");
        await box.press("Enter");
        await select.waitFor();
      };
      const rendered = (root, palette) =>
        root.and(l('[data-syntax-theme="' + palette + '"]')).waitFor();
      const background = (root) =>
        root
          .locator("pre")
          .evaluate((p) => getComputedStyle(p).backgroundColor);
      async function persist(code = 200) {
        const [response] = await Promise.all([
          page.waitForResponse(
            (r) =>
              new URL(r.url()).pathname === "/api/v1/syntax-theme" &&
              r.request().method() === "POST" &&
              r.request().postDataJSON()?.op === "save",
          ),
          btn("保存语法主题").click(),
        ]);
        assert.equal(response.status(), code, await response.text());
        return response.json();
      }

      await box.fill("Syntax theme fixture request");
      await box.press("Enter");
      await rendered(source, "dracula");
      await l(".execution").waitFor({ state: "hidden" });
      const original = await bytes();
      const appearance = await l("html").getAttribute("data-theme");
      await source.locator("pre").getByText("const",{exact:true}).first().waitFor();
      const initialColor = await background(source);
      await open();
      const names = await select
        .locator("option")
        .evaluateAll((items) => items.map((i) => i.value));
      assert.equal(names.length, 41); // adaptive, 38 native, browser-only dark and one local theme
      for (const name of ["", "dracula", "nord", "dali", "fixture"])
        assert(names.includes(name));
      assert(
        !names.some((name) => ["invalid", "entity", "symlink"].includes(name)),
      );
      await select.selectOption("nord");
      await rendered(example, "nord");
      await rendered(source, "nord");
      assert.equal(await background(source), "rgb(46, 52, 64)");
      assert.equal(await bytes(), original);
      await page.keyboard.press("Escape");
      await rendered(source, "dracula");
      assert.equal(await background(source), initialColor);

      await open();
      await select.selectOption("fixture");
      await rendered(example, "fixture");
      await rendered(source, "fixture");
      assert.equal(await background(source), "rgb(41, 27, 56)");
      const keyword = source
        .locator("pre span")
        .getByText("const", { exact: true });
      await keyword.waitFor();
      assert.equal(
        await keyword.evaluate((el) => getComputedStyle(el).color),
        "rgb(171, 205, 239)",
      );
      await appendFile(cfg, "\n# External CLI config edit\n");
      const stale = await persist(409);
      assert.equal(stale.issue.code, "config.themeChanged");
      assert.equal((await config()).theme, "dracula");
      await btn("保留草稿并使用最新基线").click();
      assert.equal(await select.inputValue(), "fixture");
      await rendered(example, "fixture");
      const after = await persist();
      assert.equal(after.configured, "fixture");
      assert.equal((await config()).theme, "fixture");
      assert.deepEqual((await config()).terminal_title, ["app-name"]);
      assert.equal(await l("html").getAttribute("data-theme"), appearance);
      await btn(
        "关闭",
        page.getByRole("dialog", { name: "语法主题", exact: true }),
      ).click();
      await rendered(source, "fixture");

      await page.reload();
      const project = btn("project", page);
      if ((await project.getAttribute("aria-expanded")) !== "true")
        await project.click();
      await l("aside button.thread")
        .and(page.getByTitle("Syntax theme fixture request", { exact: true }))
        .click();
      await rendered(source, "fixture");
      await open();
      await btn("预览自动配色").click();
      await rendered(example, "adaptive");
      const cleared = await persist();
      assert.equal(cleared.configured, null);
      assert.equal((await config()).theme, undefined);
      const nativeBytes=await bytes();
      await btn("GitHub Dark").click();
      await rendered(source,"webui/github-dark");
      await btn("Python").click();
      assert.match(await example.innerText(),/def greet/);
      await btn("Go").click();
      assert.match(await example.innerText(),/func greet/);
      await btn("保存语法主题").click();
      await page.keyboard.press("Escape");
      await rendered(source,"webui/github-dark");
      assert.equal(await bytes(),nativeBytes);
      assert.equal(await page.evaluate(()=>localStorage.getItem("webui-code-theme")),"webui/github-dark");
      await open();
      assert.equal(await select.inputValue(),"webui/github-dark");
      await btn("预览自动配色").click();
      await rendered(example,"adaptive");
      await btn("保存语法主题").click();
      await rendered(source,"adaptive");
      assert.equal(await bytes(),nativeBytes);
      assert.equal(requests, 1);
      console.log(
        "CLI /theme: 38 built-ins, local TextMate palette, live code colors, cancel, stale write guard, native persistence, and adaptive reset OK",
      );
    },
    async ({ home, cwd }) => {
      const themes = join(home, "themes");
      await mkdir(themes, { mode: 0o700 });
      await writeFile(join(themes, "fixture.tmTheme"), custom);
      await writeFile(
        join(themes, "invalid.tmTheme"),
        "<plist>invalid</plist>",
      );
      await writeFile(
        join(themes, "entity.tmTheme"),
        '<!DOCTYPE plist [<!ENTITY local "not a palette">]><plist>&local;</plist>',
      );
      await writeFile(join(cwd, "outside.tmTheme"), custom);
      await symlink(
        join(cwd, "outside.tmTheme"),
        join(themes, "symlink.tmTheme"),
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
          "[tui]",
          'theme = "dracula"',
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
