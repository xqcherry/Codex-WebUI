import assert from "node:assert/strict";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { parse } from "smol-toml";
import { localBrowser } from "./local-browser.mjs";

const claude = { marketplace: "claude-fixture", plugin: "selected" };
const cursor = { marketplace: "cursor-fixture", plugin: "converted" };
const unselected = { marketplace: claude.marketplace, plugin: "untouched" };
const initialConfig = '# Preserve user settings\nmodel = "gpt-5.4"\n';
const enabled = (rows) => ({
  enabledPlugins: Object.fromEntries(
    rows.map(({ marketplace, plugin }) => [plugin + "@" + marketplace, true]),
  ),
});
const writeJson = (path, value) =>
  writeFile(path, JSON.stringify(value), { mode: 0o600 });

async function marketplace(home, format, market, names) {
  const root = join(home, "." + format, "plugins/marketplaces", market);
  const metadata = "." + format + "-plugin";
  await mkdir(join(root, metadata), { recursive: true });
  await writeJson(join(root, metadata, "marketplace.json"), {
    name: market,
    plugins: names.map((name) => ({
      name,
      source: "./plugins/" + name,
      description: "Fixture plugin",
    })),
  });
  for (const name of names) {
    const plugin = join(root, "plugins", name, metadata);
    await mkdir(plugin, { recursive: true });
    await writeJson(join(plugin, "plugin.json"), {
      name,
      version: "1.0.0",
      description: "Harmless local fixture",
    });
  }
  return root;
}

await localBrowser(
  async ({ page, home, cwd }) => {
    const config = join(home, "config.toml");
    let authenticatedHeaders;
    const fixtureSetting = join(home, "../.claude/settings.json");
    const label = () =>
      page.getByRole("dialog", { name: "用户插件迁移", exact: true });
    const button = (name, scope = label()) =>
      scope.getByRole("button", { name, exact: true });
    const response = (op) =>
      page.waitForResponse(
        (r) =>
          new URL(r.url()).pathname === "/api/v1/plugin-import" &&
          r.request().postDataJSON()?.op === op,
      );
    async function act(op, locator, status = 200) {
      const pending = response(op);
      await locator.click();
      const result = await pending;
      const headers = await result.request().allHeaders();
      authenticatedHeaders = Object.fromEntries(
        Object.entries(headers).filter(([key]) => key.startsWith("x-")),
      );
      assert.equal(result.status(), status, await result.text());
      return result.json();
    }
    const select = async (row) =>
      act(
        "preview",
        button(
          "预览安装",
          label()
            .locator("article")
            .filter({
              has: page.getByText(row.plugin, { exact: true }),
            }),
        ),
      );
    const scan = () => act("scan", button("扫描用户插件"));
    const install = (status) => act("apply", button("确认安装并启用"), status);
    const message = page.getByLabel("消息", { exact: true });
    async function open() {
      await message.fill("/import");
      await message.press("Enter");
      await page
        .getByRole("dialog", { name: "项目迁移", exact: true })
        .getByRole("button", {
          name: "用户插件迁移",
          exact: true,
        })
        .click();
      await label().waitFor();
    }
    await open();
    assert.deepEqual((await scan()).rows, [claude, unselected]);
    await select(claude);
    await label().getByText(home, { exact: true }).waitFor();
    await button("取消预览").click();
    assert.equal(await readFile(config, "utf8"), initialConfig);

    await select(claude);
    await writeJson(join(home, "../.claude/settings.local.json"), {
      other: true,
    });
    assert.deepEqual(
      JSON.parse(await readFile(fixtureSetting, "utf8")),
      enabled([claude, unselected]),
    );
    const stale = await install(409);
    assert.match(stale.error, /已经变化|已变化/);
    assert.equal(await readFile(config, "utf8"), initialConfig);
    await scan();

    const rejected = await page.evaluate(
      async ({ cwd, authenticatedHeaders, ...data }) => {
        const res = await fetch("/api/v1/plugin-import", {
          method: "POST",
          headers: {
            "content-type": "application/json",
            ...authenticatedHeaders,
          },
          body: JSON.stringify({
            op: "preview",
            migrationSource: "claude-code",
            cwd,
            ...data,
          }),
        });
        return res.status;
      },
      { cwd, authenticatedHeaders, ...claude },
    );
    assert.equal(
      rejected,
      400,
      "the native home import route accepted a project path",
    );

    await select(claude);
    assert.deepEqual(await install(), {
      id: "selected@claude-fixture",
      installed: true,
      enabled: true,
    });
    await label().getByText("CLI 已确认安装并启用").waitFor();
    let text = await readFile(config, "utf8");
    assert(text.includes("# Preserve user settings"));
    assert.equal(parse(text).plugins["selected@claude-fixture"].enabled, true);
    assert(!Object.hasOwn(parse(text).plugins, "untouched@claude-fixture"));
    assert(!text.includes("project-only"));
    assert.deepEqual((await scan()).rows, [unselected]);

    await label().getByRole("button", { name: "Cursor", exact: true }).click();
    assert.deepEqual((await scan()).rows, [cursor]);
    await select(cursor);
    assert.deepEqual(await install(), {
      id: "converted@cursor-fixture",
      installed: true,
      enabled: true,
    });
    text = await readFile(config, "utf8");
    assert.equal(parse(text).plugins["converted@cursor-fixture"].enabled, true);
    await button("查看已安装扩展").click();
    const extensions = page.getByRole("dialog", {
      name: "Hooks 与扩展",
      exact: true,
    });
    for (const { plugin } of [claude, cursor])
      await extensions
        .locator("article")
        .filter({
          has: page.getByText(plugin, { exact: true }),
        })
        .getByText("已启用", { exact: true })
        .waitFor();
    console.log(
      "CLI user plugin migration: Claude Code + Cursor, cancelled/stale and project-scope rejected, selected plugins installed and enabled",
    );
  },
  async ({ root, cwd, home }) => {
    const claudeMarket = await marketplace(root, "claude", claude.marketplace, [
      claude.plugin,
      unselected.plugin,
      "project-only",
    ]);
    await marketplace(root, "cursor", cursor.marketplace, [cursor.plugin]);
    await mkdir(
      join(root, ".cursor/plugins/cache", cursor.marketplace, cursor.plugin),
      { recursive: true },
    );
    await writeJson(
      join(root, ".claude/settings.json"),
      enabled([claude, unselected]),
    );
    await writeJson(join(root, ".claude/plugins/known_marketplaces.json"), {
      [claude.marketplace]: {
        source: { source: "directory", path: claudeMarket },
        installLocation: claudeMarket,
      },
    });
    await mkdir(join(cwd, ".claude"));
    await writeJson(
      join(cwd, ".claude/settings.json"),
      enabled([{ marketplace: claude.marketplace, plugin: "project-only" }]),
    );
    await writeFile(join(home, "config.toml"), initialConfig, { mode: 0o600 });
  },
);
