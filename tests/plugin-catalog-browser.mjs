import assert from "node:assert/strict";
import { appendFile, mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { parse } from "smol-toml";
import { localBrowser } from "./local-browser.mjs";
import { pickChoice } from "./choice-menu.mjs";

const initial = '# Keep this unrelated setting\nmodel = "offline"\n';
const identity = "trial@user-market";
async function seedMarket(root, marketplace, names) {
  const directory = join(root, ".agents/plugins");
  await mkdir(directory, { recursive: true });
  await writeFile(
    join(directory, "marketplace.json"),
    JSON.stringify({
      name: marketplace,
      plugins: names.map((name) => ({
        name,
        source: { source: "local", path: "./plugins/" + name },
        policy: { installation: "AVAILABLE", authentication: "ON_INSTALL" },
      })),
    }),
  );
  for (const name of names) {
    const target = join(root, "plugins", name);
    await mkdir(join(target, ".codex-plugin"), { recursive: true });
    await writeFile(
      join(target, ".codex-plugin/plugin.json"),
      JSON.stringify({
        name,
        version: "1.0.0",
        description: "Test description: " + name,
        skills: "./skills/",
      }),
    );
    const skill = join(target, "skills", "test-starter");
    await mkdir(skill, { recursive: true });
    await writeFile(
      join(skill, "SKILL.md"),
      "---\nname: test-starter\ndescription: A fixture skill\n---\nFixture only.\n",
    );
  }
}

await localBrowser(
  async ({ page, cwd, home, restart, l }) => {
    const config = join(home, "config.toml");
    const box = page.getByLabel("消息", { exact: true });
    const panel = page.getByRole("dialog", { name: "插件市场", exact: true });
    const button = (name) => panel.getByRole("button", { name, exact: true });
    const open = async () => {
      await box.fill("/plugins");
      await box.press("Enter");
      await panel.waitFor();
    };
    const status = (text) =>
      panel.getByRole("status").filter({ hasText: text });
    const details = () => button("查看插件 " + identity).click();
    const list = panel.getByLabel("搜索插件", { exact: true });
    const pendingList = page.waitForResponse(
      (r) =>
        r.ok() &&
        r.url().endsWith("/plugin-catalog") &&
        r.request().postDataJSON().op === "list",
    );
    await open();
    const firstList = await pendingList;
    const { rows } = await firstList.json();
    assert.deepEqual(rows.map((row) => row.identity).sort(), [
      "another@user-market",
      identity,
    ]);
    const headers = Object.fromEntries(
      Object.entries(await firstList.request().allHeaders()).filter(([key]) =>
        key.startsWith("x-"),
      ),
    );
    const invalid = await page.evaluate(
      async ({ id, headers }) => {
        const r = await fetch("/api/v1/plugin-catalog", {
          method: "POST",
          headers: { ...headers, "Content-Type": "application/json" },
          body: JSON.stringify({
            op: "inspect",
            id,
            marketplacePath: "/not-in-catalog",
          }),
        });
        return r.status;
      },
      { id: rows[0].id, headers },
    );
    assert.equal(invalid, 400);
    await list.fill("trial");
    await button("查看插件 " + identity).waitFor();
    assert.equal(await button("查看插件 another@user-market").count(), 0);
    await details();
    await panel.getByText("Test description: trial", { exact: true }).waitFor();
    assert(!(await panel.innerText()).includes(join(cwd, "..", "plugins")));
    await button("预览插件安装").click();
    await button("取消").click();
    assert.equal(await readFile(config, "utf8"), initial);

    await button("预览插件安装").click();
    await appendFile(config, "\n# External revision\n");
    await button("确认安装插件").click();
    await panel
      .getByRole("alert")
      .filter({ hasText: "插件目录或配置已变化" })
      .waitFor();
    assert.equal(
      await readFile(config, "utf8"),
      initial + "\n# External revision\n",
    );

    await details();
    await button("预览插件安装").click();
    await button("确认安装插件").click();
    await status("CLI 已确认插件安装并启用").waitFor();
    const after = await readFile(config, "utf8");
    assert.equal(parse(after).plugins[identity].enabled, true);
    assert(!Object.hasOwn(parse(after).plugins, "another@user-market"));
    assert(after.includes("# External revision"));
    await restart();
    await l("nav .folder")
      .filter({ has: page.locator('button[aria-description="~/project"]') })
      .getByTitle("新建项目对话")
      .click();
    const command = async (text) => {
      await box.fill(text);
      await box.press("Enter");
    };
    const integrations = page.getByRole("dialog", {
      name: "Skills 与 MCP",
      exact: true,
    });
    const skill = integrations
      .locator("button.skill")
      .filter({ hasText: "trial:test-starter" });
    const manager = l(".skillManager");
    const managerButton = (name) =>
      manager.getByRole("button", { name, exact: true });
    const firstSkillList = page.waitForResponse(
      (r) =>
        r.ok() &&
        r.url().endsWith("/api/v1/skills") &&
        r.request().postDataJSON()?.op === "list",
    );
    await command("/skills");
    await integrations.waitFor();
    await skill
      .getByText("trial:test-starter · 插件技能 · " + identity, { exact: true })
      .waitFor();
    await integrations
      .getByRole("button", { name: "管理本地技能", exact: true })
      .click();
    const discovery = await firstSkillList;
    const { items } = await discovery.json();
    const owned = items.find((item) => item.name === "trial:test-starter");
    const personal = items.find((item) => item.name === "test-starter");
    assert(owned && personal);
    assert.equal(owned.pluginId, identity);
    assert.equal(owned.mutable, false);
    assert.equal(personal.mutable, true);
    assert.equal(Object.hasOwn(owned, "path"), false);
    const headerSet = Object.fromEntries(
      Object.entries(await discovery.request().allHeaders()).filter(([name]) =>
        name.startsWith("x-"),
      ),
    );
    const disallowed = await page.evaluate(
      async ({ headers, cwd, id }) => {
        const response = await fetch("/api/v1/skills", {
          method: "POST",
          headers: { ...headers, "Content-Type": "application/json" },
          body: JSON.stringify({ op: "toggle", cwd, id, enabled: false }),
        });
        return response.status;
      },
      { headers: headerSet, cwd, id: owned.id },
    );
    assert.equal(disallowed, 409);
    const origin = managerButton("技能来源筛选");
    await pickChoice(page, origin, { key: "plugin" });
    const articles = manager.locator("article");
    assert.equal(await articles.count(), 1);
    await articles.getByText("由插件管理", { exact: true }).waitFor();
    assert.equal(
      await articles.getByRole("button", { name: "停用" }).count(),
      0,
    );
    await pickChoice(page, origin, { key: "user" });
    await articles.getByText("test-starter", { exact: true }).waitFor();
    assert.equal(
      await articles.getByText("trial:test-starter", { exact: true }).count(),
      0,
    );
    await page.keyboard.press("Escape");
    await command("/skills " + identity);
    await skill.click();
    const chip = l(".chips").getByRole("button", {
      name: "trial:test-starter",
      exact: true,
    });
    assert.match(await chip.getAttribute("title"), /trial@user-market/);
    await chip.click();
    await box.fill("$trial");
    const option = page
      .getByRole("option")
      .filter({ hasText: /trial:test-starter/ });
    await option.getByText("插件技能 · " + identity, { exact: true }).waitFor();
    await box.press("Enter");
    await chip.waitFor();
    await chip.click();
    await open();
    await panel.getByLabel("仅显示已安装插件").check();
    await panel.getByText("已安装", { exact: true }).waitFor();
    assert.equal(await button("查看插件 another@user-market").count(), 0);
    await details();
    await button("预览插件卸载").click();
    await button("确认卸载插件").click();
    await status("CLI 已确认插件卸载").waitFor();
    const removed = parse(await readFile(config, "utf8"));
    assert(!Object.hasOwn(removed.plugins ?? {}, identity));
    assert.equal(removed.model, "offline");
    await panel.getByLabel("仅显示已安装插件").uncheck();
    await l(".plugin-catalog li")
      .filter({ hasText: "trial · user-market" })
      .getByText("未安装", { exact: true })
      .waitFor();
    await page.keyboard.press("Escape");
    await command("/skills");
    await integrations
      .getByText("test-starter · 用户技能", { exact: true })
      .waitFor();
    assert.equal(await skill.count(), 0);
    console.log(
      "Native skill origins: plugin metadata and standalone toggle guard, scope filters, both selection routes, uninstall refresh and personal skill preserved OK",
    );
    console.log(
      "Native plugin marketplace: scoped listing/search/details, invalid API path, cancel/stale, install, restart and uninstall readback OK",
    );
  },
  async ({ root, home, cwd }) => {
    await seedMarket(root, "user-market", ["trial", "another"]);
    await seedMarket(cwd, "project-only", ["not-global"]);
    const skill = join(home, "skills", "test-starter");
    await mkdir(skill, { recursive: true });
    await writeFile(
      join(skill, "SKILL.md"),
      "---\nname: test-starter\ndescription: An independent personal skill\n---\nFixture only.\n",
    );
    await writeFile(join(home, "config.toml"), initial, { mode: 0o600 });
  },
);
