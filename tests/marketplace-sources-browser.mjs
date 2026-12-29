import assert from "node:assert/strict";
import {
  appendFile,
  mkdir,
  readFile,
  symlink,
  writeFile,
} from "node:fs/promises";
import { dirname, join } from "node:path";
import { parse } from "smol-toml";
import { localBrowser } from "./local-browser.mjs";

const marketName = "fixture-market";
const pluginId = "trial@" + marketName;
const initial = '# keep unrelated user setting\nmodel = "offline"\n';
const manifest = JSON.stringify({
  name: marketName,
  plugins: [
    {
      name: "trial",
      source: { source: "local", path: "./plugins/trial" },
      policy: { installation: "AVAILABLE", authentication: "ON_USE" },
    },
  ],
});

await localBrowser(
  async ({ page, home, cwd, restart }) => {
    const market = join(dirname(cwd), "market-fixture");
    const sourceFile = join(market, ".agents/plugins/marketplace.json");
    const pluginFile = join(market, "plugins/trial/.codex-plugin/plugin.json");
    const config = join(home, "config.toml");
    const box = page.getByLabel("消息", { exact: true });
    const catalog = page.getByRole("dialog", { name: "插件市场", exact: true });
    const sources = page.getByRole("dialog", {
      name: "管理市场来源",
      exact: true,
    });
    const button = (name, scope = sources) =>
      scope.getByRole("button", { name, exact: true });
    const alert = (text) =>
      sources.getByRole("alert").filter({ hasText: text }).waitFor();
    const status = (text) =>
      sources.getByRole("status").filter({ hasText: text }).waitFor();
    const matches = (res, op) =>
      res.url().endsWith("/api/v1/marketplace-sources") &&
      res.request().postDataJSON()?.op === op;
    const openCatalog = async () => {
      await box.fill("/plugins");
      // After a restart the editor can render before SSE restores capabilities.
      await page.locator("#slash-plugins:enabled").waitFor();
      await box.press("Enter");
      await catalog.waitFor();
    };
    const openSources = () => button("管理市场来源", catalog).click();
    const readConfig = async () => parse(await readFile(config, "utf8"));

    await openCatalog();
    const listed = page.waitForResponse((r) => r.ok() && matches(r, "read"));
    await openSources();
    await sources.getByText("没有显式登记的市场来源").waitFor();
    const firstHeaders = Object.fromEntries(
      Object.entries(await (await listed).request().allHeaders()).filter(
        ([key]) => key.startsWith("x-"),
      ),
    );
    const rejected = await page.evaluate(
      async ({ headers, source }) => {
        const result = await fetch("/api/v1/marketplace-sources", {
          method: "POST",
          headers: { ...headers, "Content-Type": "application/json" },
          body: JSON.stringify({ op: "add", source }),
        });
        return result.status;
      },
      { headers: firstHeaders, source: join(dirname(cwd), "linked-market") },
    );
    assert.equal(rejected, 400);
    assert.equal(await readFile(config, "utf8"), initial);
    await button("选择市场目录").click();
    await button("market-fixture").click();
    await button("选择此文件夹").click();
    await button("预览登记来源").click();
    const preview = sources.getByRole("article", { name: "市场来源预览" });
    await preview.getByText("trial", { exact: true }).waitFor();
    await button("取消").click();
    assert.equal(await readFile(config, "utf8"), initial);

    await button("预览登记来源").click();
    await preview.waitFor();
    await appendFile(sourceFile, "\n");
    await button("确认登记来源").click();
    await alert("市场来源或配置已变化");
    assert.equal(await readFile(config, "utf8"), initial);
    await writeFile(sourceFile, manifest);

    await button("预览登记来源").click();
    await preview.waitFor();
    await button("确认登记来源").click();
    await status("CLI 已确认登记市场来源");
    assert.equal((await readConfig()).marketplaces[marketName].source, market);
    assert(
      !(await readConfig()).plugins,
      "registering a source must not install",
    );
    await button("返回插件市场").click();
    await button("查看插件 " + pluginId, catalog).click();
    await button("预览插件安装", catalog).click();
    await button("确认安装插件", catalog).click();
    await catalog
      .getByRole("status")
      .filter({ hasText: "CLI 已确认插件安装并启用" })
      .waitFor();

    const read = page.waitForResponse((r) => r.ok() && matches(r, "read"));
    await openSources();
    const response = await read;
    const held = (await response.json()).rows.find(
      (row) => row.name === marketName,
    );
    assert(held?.inUse);
    const remove = button("预览移除来源 " + marketName);
    assert(await remove.isDisabled());
    const headers = Object.fromEntries(
      Object.entries(await response.request().allHeaders()).filter(([key]) =>
        key.startsWith("x-"),
      ),
    );
    const denied = await page.evaluate(
      async ({ headers, id }) => {
        const r = await fetch("/api/v1/marketplace-sources", {
          method: "POST",
          headers: { ...headers, "Content-Type": "application/json" },
          body: JSON.stringify({ op: "remove", id }),
        });
        return { status: r.status, body: await r.json() };
      },
      { headers, id: held.id },
    );
    assert.equal(denied.status, 409);
    assert.match(denied.body.error, /请先卸载/);
    assert.equal((await readConfig()).plugins[pluginId].enabled, true);

    await button("返回插件市场").click();
    await button("查看插件 " + pluginId, catalog).click();
    await button("预览插件卸载", catalog).click();
    await button("确认卸载插件", catalog).click();
    await catalog
      .getByRole("status")
      .filter({ hasText: "CLI 已确认插件卸载" })
      .waitFor();
    await restart();
    await openCatalog();
    await openSources();
    await remove.click();
    await preview.getByText(marketName, { exact: true }).waitFor();
    await button("取消").click();
    assert.equal((await readConfig()).marketplaces[marketName].source, market);
    await remove.click();
    await button("确认移除来源").click();
    await status("CLI 已确认移除市场来源");
    assert.equal((await readConfig()).marketplaces?.[marketName], undefined);
    assert.equal((await readConfig()).model, "offline");
    assert.equal(await readFile(sourceFile, "utf8"), manifest);
    assert.equal(
      parse(await readFile(config, "utf8")).plugins?.[pluginId],
      undefined,
    );
    assert.equal(JSON.parse(await readFile(pluginFile, "utf8")).name, "trial");
    await button("返回插件市场").click();
    await catalog.getByText("没有匹配的本机插件", { exact: true }).waitFor();
    console.log(
      "Native marketplace sources: picker, metadata stale and cancellation, add, install removal guard, restart, source-only removal and readback OK",
    );
  },
  async ({ root, home }) => {
    const market = join(root, "market-fixture");
    const catalog = join(market, ".agents/plugins");
    const plugin = join(market, "plugins/trial/.codex-plugin");
    await mkdir(catalog, { recursive: true, mode: 0o700 });
    await mkdir(plugin, { recursive: true, mode: 0o700 });
    await symlink(market, join(root, "linked-market"), "dir");
    await writeFile(join(catalog, "marketplace.json"), manifest, {
      mode: 0o600,
    });
    await writeFile(
      join(plugin, "plugin.json"),
      JSON.stringify({ name: "trial", version: "1.0.0" }),
    );
    await writeFile(join(home, "config.toml"), initial, { mode: 0o600 });
  },
);
