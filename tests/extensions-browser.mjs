import { localBrowser } from "./local-browser.mjs";
import assert from "node:assert/strict";
import { mkdir, writeFile, readFile } from "node:fs/promises";
import { join } from "node:path";
async function prepare({ root, home }) {
  const marketplace = join(root, ".agents/plugins");
  await mkdir(marketplace, { recursive: true });
  const manifest = JSON.stringify({
    name: "trial",
    version: "1.0.0",
    description: "local fixture",
  });
  for (const path of [
    join(root, "plugins/trial/.codex-plugin"),
    join(home, "plugins/cache/localtest/trial/1.0.0/.codex-plugin"),
  ]) {
    await mkdir(path, { recursive: true });
    await writeFile(join(path, "plugin.json"), manifest);
  }
  await writeFile(
    join(marketplace, "marketplace.json"),
    JSON.stringify({
      name: "localtest",
      plugins: [
        {
          name: "trial",
          source: { source: "local", path: "./plugins/trial" },
          policy: { installation: "AVAILABLE", authentication: "ON_INSTALL" },
        },
      ],
    }),
  );
  await writeFile(
    join(home, "config.toml"),
    '[plugins."trial@localtest"]\nenabled = true\n',
    { mode: 0o600 },
  );
  await writeFile(
    join(home, "hooks.json"),
    JSON.stringify({
      hooks: {
        Stop: [{ hooks: [{ type: "command", command: "printf not-for-ui" }] }],
      },
    }),
  );
}
await localBrowser(async ({ page, cwd, l }) => {
  const button = (name) =>
    page.getByRole("button", { name, exact: true }).click();
  await page.getByRole("button", { name: /设置/ }).click();
  await page.getByRole("button", { name: "技能与扩展", exact: true }).click();
  await button("Hooks 与扩展");
  const panel = l(".defaultsPanel");
  await panel.getByText(/已启用 未信任/).waitFor();
  assert(!(await panel.innerText()).includes("not-for-ui"));
  const hook = panel.locator("article").filter({ hasText: "stop" });
  await hook.locator("summary").click();
  await hook
    .locator("pre")
    .getByText(/printf not-for-ui/)
    .waitFor();
  await hook.locator("summary").click();
  for (const name of ["stop", "trial"]) {
    const item = panel.locator("article").filter({ hasText: name });
    for (const action of ["停用", "启用"]) {
      await item.getByRole("button", { name: action }).click();
      await button("确认" + action);
      await item.getByText(new RegExp("已" + action)).waitFor();
    }
  }
  await panel.getByText(/已启用 未信任/).waitFor();
  assert.equal(
    await panel.getByRole("button", { name: "更多操作" }).count(),
    0,
  );
  await button("返回设置");
  await button("Hooks 与扩展");
  await panel.getByText(/已启用 未信任/).waitFor();
  const cfg = await readFile(join(cwd, "../.codex/config.toml"), "utf8");
  assert(cfg.includes("[hooks.state.") && !cfg.includes("trusted_hash"));
  console.log(
    "Native Hooks and installed local extension toggles round-trip without granting trust; command visible on expansion OK",
  );
}, prepare);
