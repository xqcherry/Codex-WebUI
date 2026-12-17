// Native preset slots and both real display surfaces in an isolated browser.
import assert from "node:assert/strict";
import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { parse } from "smol-toml";
import { localBrowser } from "./local-browser.mjs";

const content = `model_provider = "fixture"
model = "gpt-5.4"

[model_providers.fixture]
name = "No inference expected"
base_url = "http://127.0.0.1:1/v1"
wire_api = "responses"

[tui]
terminal_title = ["project", "app-name"]
status_line = ["model-name", "project-root"]
status_line_use_colors = true

[tui.presets.0]
input = "/title project-name"
label = "Native preset"
`;

await localBrowser(
  async ({ page, l, home }) => {
    const cfg = join(home, "config.toml");
    const raw = () => readFile(cfg, "utf8");
    const config = async () => parse(await raw()).tui;
    const dialog = page.getByRole("dialog", { name: "预设", exact: true });
    const msg = page.getByLabel("消息", { exact: true });
    const status = l("main").getByRole("list", {
      name: "CLI 状态栏",
      exact: true,
    });
    const inputs = page.getByLabel("提示语或斜杠命令", { exact: true });
    const btn = (name, root = dialog) =>
      root.getByRole("button", { name, exact: true });
    const open = () => btn("预设", page).click();
    const close = () => page.keyboard.press("Escape");
    const title = (value) =>
      page.waitForFunction((text) => document.title === text, value);
    async function slash(command) {
      await msg.fill(command);
      await msg.press("Enter");
    }
    const failures = [];
    page.on("request", (r) => {
      if (new URL(r.url()).pathname === "/api/v1/action")
        failures.push(r.postData());
    });
    async function capture(source, input, slot) {
      const bytes = await raw();
      await dialog.getByText("从当前设置生成", { exact: true }).click();
      await btn(source).click();
      await inputs.waitFor();
      assert.equal(await inputs.inputValue(), input);
      await btn("选择槽位 " + slot).click();
      await btn("预览变更").click();
      await btn("确认保存").waitFor();
      await dialog.getByText(input, { exact: true }).waitFor();
      assert.equal(await raw(), bytes);
      await btn("确认保存").click();
      await dialog.getByText("预设已保存并核对", { exact: true }).waitFor();
      assert.equal((await config()).presets[slot].input, input);
    }

    await title("project | Codex");
    await status.locator('[data-field="project-name"]').waitFor();
    await open();
    await capture("从当前窗口标题生成", "/title project-name app-name", 4);
    await capture(
      "从当前状态栏生成",
      "/statusline model project-name --colors",
      5,
    );
    await close();

    await slash("/title --clear");
    await title("Codex · Local");
    await slash("/statusline --clear --no-colors");
    await status.waitFor({ state: "hidden" });
    await open();
    await capture("从当前窗口标题生成", "/title --clear", 6);
    await capture("从当前状态栏生成", "/statusline --clear --no-colors", 7);
    await close();

    await msg.fill("Untouched composer draft");
    const beforeReplay = await raw();
    await open();
    await btn("运行槽位 4").press("4");
    await dialog.waitFor({ state: "hidden" });
    await title("project | Codex");
    assert.equal(await msg.inputValue(), "Untouched composer draft");
    await status.waitFor({ state: "hidden" });

    await open();
    await btn("运行槽位 5").click();
    await status.locator('[data-field="project-name"]').waitFor();
    assert.equal(await status.getAttribute("data-colors"), "true");
    assert.equal(await msg.inputValue(), "Untouched composer draft");

    await open();
    await btn("运行槽位 6").click();
    await title("Codex · Local");
    await open();
    await btn("运行槽位 7").click();
    await status.waitFor({ state: "hidden" });
    assert.equal(await msg.inputValue(), "Untouched composer draft");
    assert.equal(await raw(), beforeReplay);
    assert.equal((await config()).presets[0].input, "/title project-name");
    assert.deepEqual(failures, []);

    await page.reload();
    const project = btn("project", page);
    if ((await project.getAttribute("aria-expanded")) !== "true")
      await project.click();
    await btn("新建项目对话", page).click();
    await open();
    await btn("运行槽位 0").click();
    await title("project");
    await open();
    await btn("运行槽位 6").click();
    await title("Codex · Local");
    assert.equal(
      (await config()).presets[7].input,
      "/statusline --clear --no-colors",
    );
    assert.equal(await raw(), beforeReplay);
    assert.deepEqual(failures, []);
    const unfamiliar = beforeReplay.replace(
      /^terminal_title\s*=.*$/m,
      'terminal_title = ["app-name", "future-title-field"]',
    );
    assert.notEqual(unfamiliar, beforeReplay);
    await writeFile(cfg, unfamiliar);
    await page.reload();
    await open();
    await dialog
      .getByText("当前布局含未识别的字段，已保留原布局", { exact: true })
      .waitFor();
    await dialog.getByText("从当前设置生成", { exact: true }).click();
    assert.equal(await btn("从当前窗口标题生成").isDisabled(), true);
    assert.equal(await btn("从当前状态栏生成").isEnabled(), true);
    assert.equal(await raw(), unfamiliar);
    console.log(
      "CLI layout presets: configured and temporary snapshots, empty fields and colors, native slots, recall after reload, unknown field guard and draft isolation OK",
    );
  },
  ({ home }) => writeFile(join(home, "config.toml"), content, { mode: 0o600 }),
);
