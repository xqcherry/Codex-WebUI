import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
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

const initial = '# project preference stays\nmodel_reasoning_effort = "low"\n';
const userInitial = '# unchanged by project actions\nmodel = "offline"\n';
const pluginId = "trial@repo-market";

async function seed(root, name, plugins) {
  const market = join(root, ".agents", "plugins");
  await mkdir(market, { recursive: true });
  await writeFile(
    join(market, "marketplace.json"),
    JSON.stringify({
      name,
      plugins: plugins.map((p) => ({
        name: p,
        source: { source: "local", path: "./plugins/" + p },
        policy: { installation: "AVAILABLE", authentication: "ON_USE" },
      })),
    }),
  );
  for (const plugin of plugins.filter((p) => p !== "link-outside")) {
    const folder = join(root, "plugins", plugin, ".codex-plugin");
    await mkdir(folder, { recursive: true });
    await writeFile(
      join(folder, "plugin.json"),
      JSON.stringify({
        name: plugin,
        version: "1.0.0",
        description: "Repository fixture: " + plugin,
      }),
    );
  }
}

await localBrowser(
  async ({ page, cwd, home, l }) => {
    const global = join(home, "config.toml"),
      local = join(cwd, ".codex/config.toml");
    const box = page.getByLabel("消息", { exact: true });
    const panel = page.getByRole("dialog", { name: "插件市场", exact: true });
    const button = (name) => panel.getByRole("button", { name, exact: true });
    const assertConfig = async (enabled, expectedUser) => {
      const raw = await readFile(local, "utf8");
      assert(raw.includes("# project preference stays"));
      assert.equal(parse(raw).model_reasoning_effort, "low");
      const record = parse(raw).plugins?.[pluginId];
      if (enabled === null) assert.equal(record, undefined);
      else assert.equal(record?.enabled, enabled);
      assert.equal(await readFile(global, "utf8"), expectedUser);
    };
    const firstList = page.waitForResponse(
      (r) => r.ok() && r.url().endsWith("/api/v1/plugin-catalog"),
    );
    await box.fill("/plugins");
    await box.press("Enter");
    await button("查看插件 personal@user-market").waitFor();
    assert.equal(await button("查看插件 " + pluginId).count(), 0);
    const req = (await firstList).request();
    const headers = Object.fromEntries(
      Object.entries(await req.allHeaders()).filter(([key]) =>
        key.startsWith("x-"),
      ),
    );
    const unauthorized = await page.evaluate(
      async ({ headers, home }) => {
        const result = await fetch("/api/v1/plugin-catalog", {
          method: "POST",
          headers: { ...headers, "Content-Type": "application/json" },
          body: JSON.stringify({ op: "list", cwd: home }),
        });
        return result.status;
      },
      { headers, home },
    );
    assert.equal(unauthorized, 403);

    await button("当前项目市场").click();
    await panel
      .getByRole("alert")
      .getByText("CLI 尚未信任此项目，项目插件设置未开放")
      .waitFor();
    await assertConfig(null, userInitial);
    const trust =
      "\n[projects." + JSON.stringify(cwd) + ']\ntrust_level = "trusted"\n';
    await appendFile(global, trust);
    assert.equal(await button("刷新插件市场").count(), 0);
    await button("用户插件市场").click();
    await button("当前项目市场").click();
    await button("查看插件 " + pluginId).waitFor();
    assert.equal(await button("查看插件 link-outside@repo-market").count(), 0);
    assert.equal(await button("查看插件 personal@user-market").count(), 0);
    await button("查看插件 " + pluginId).click();
    await panel
      .getByText("Repository fixture: trial", { exact: true })
      .waitFor();
    await button("为项目启用").click();
    await button("取消").click();
    await assertConfig(null, userInitial + trust);

    await button("为项目启用").click();
    await appendFile(local, "# external edit after preview\n");
    await button("确认项目插件变更").click();
    await panel
      .getByRole("alert")
      .filter({ hasText: "插件目录或配置已变化" })
      .waitFor();
    await assertConfig(null, userInitial + trust);

    let nativeWrites = 0;
    page.on("request", (r) => {
      if (
        r.url().endsWith("/plugin-catalog") &&
        r.postDataJSON()?.op === "configure"
      )
        nativeWrites++;
    });
    const mutate = async (buttonName, expected) => {
      await button("查看插件 " + pluginId).click();
      await button(buttonName).click();
      await button("确认项目插件变更").click();
      await panel
        .getByRole("status")
        .filter({ hasText: "CLI 已核对项目插件状态" })
        .waitFor();
      await assertConfig(expected, userInitial + trust);
    };
    await mutate("为项目启用", true);
    await button("查看插件 " + pluginId).click();
    await panel
      .getByText("当前项目的显式设置：已启用", { exact: true })
      .waitFor();
    await button("返回列表").click();
    await mutate("为项目停用", false);
    await mutate("清除项目覆盖", null);
    assert.equal(nativeWrites, 3);
    assert(
      (await readFile(local, "utf8")).includes("# external edit after preview"),
    );

    await button("用户插件市场").click();
    await button("查看插件 personal@user-market").waitFor();
    assert.equal(await button("查看插件 " + pluginId).count(), 0);
    await page.keyboard.press("Escape");
    assert.equal(await l(".plugin-catalog").count(), 0);
    console.log(
      "Native project plugins: trust gate, scoped discovery, preview/cancel, stale conflict, enable/disable/reset and unchanged user config OK",
    );
  },
  async ({ root, cwd, home }) => {
    execFileSync("/usr/bin/git", ["init", "-q", cwd], {
      env: { HOME: root, PATH: "/usr/bin:/bin" },
    });
    await seed(root, "user-market", ["personal"]);
    await seed(cwd, "repo-market", ["trial", "link-outside"]);
    await symlink(
      join(root, "plugins/personal"),
      join(cwd, "plugins/link-outside"),
      "dir",
    );
    await mkdir(join(cwd, ".codex"), { mode: 0o700 });
    await writeFile(join(cwd, ".codex/config.toml"), initial, { mode: 0o600 });
    await writeFile(join(home, "config.toml"), userInitial, { mode: 0o600 });
  },
);
