import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { appendFile, mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { promisify } from "node:util";
import { parse } from "smol-toml";
import { codexLauncher } from "../apps/bff/compat.mts";
import { localBrowser } from "./local-browser.mjs";

const original = `check_for_update_on_startup = false
model_provider = "fixture"
model = "offline"
[model_providers.fixture]
name = "No inference expected"
base_url = "http://127.0.0.1:1/v1"
wire_api = "responses"
[tui]
screen_reader_detection_done = true
[tui.keymap.editor]
move_line_end = "f10"
`;

const exec = promisify(execFile);
async function nativeReadback(home, raw) {
  const nested = join(dirname(home), "native-check");
  await mkdir(nested);
  await writeFile(join(nested, "config.toml"), raw, { mode: 0o600 });
  const cli = "'" + (await codexLauncher()).replaceAll("'", "'\\''") + "'";
  const tmux = async (...args) =>
    (
      await exec("tmux", ["-S", join(nested, "t"), ...args], {
        cwd: nested,
        env: {
          HOME: nested,
          CODEX_HOME: nested,
          TERM: "xterm-256color",
          PATH: process.env.PATH,
          LANG: "C.UTF-8",
        },
      })
    ).stdout;
  const keys = (...args) => tmux("send-keys", "-t", "test", ...args);
  const screen = () => tmux("capture-pane", "-pt", "test");
  async function waitFor(text) {
    for (let i = 0; i < 75; i++) {
      const output = await screen();
      if (output.includes(text)) return;
      await sleep(80);
    }
    throw Error(await screen());
  }
  try {
    await tmux(
      "new-session",
      "-d",
      "-s",
      "test",
      "-x",
      "120",
      "-y",
      "40",
      cli + " --no-daemon --no-alt-screen",
    );
    await waitFor("Ask Codex");
    await keys("-l", "untouched");
    await waitFor("› untouched");
    await keys("F12");
    await keys("-l", "start-");
    await waitFor("› start-untouched");
    await keys("F10");
    await keys("-l", "--", "-end");
    await waitFor("› start-untouched-end");
  } finally {
    await tmux("kill-server").catch(() => {});
  }
}

await localBrowser(
  async ({ page, l, home }) => {
    const cfg = join(home, "config.toml");
    const read = () => readFile(cfg, "utf8");
    const map = async () => parse(await read()).tui.keymap;
    const box = page.getByLabel("消息", { exact: true });
    const button = (name) => page.getByRole("button", { name, exact: true });
    const open = async () => {
      await page.keyboard.press("Control+k");
      await page.getByLabel("搜索对话与命令", { exact: true }).fill(">keymap");
      await l(".commands button").filter({ hasText: "CLI 快捷键" }).click();
    };
    const context = page.getByLabel("快捷键场景", { exact: true });
    const action = page.getByLabel("快捷键动作", { exact: true });
    const bindings = page.getByLabel("按键绑定（每行一种）", { exact: true });
    const save = button("保存绑定");
    const saved = () =>
      l(".cliKeymap").getByText("CLI 快捷键已保存并核对").waitFor();
    const alert = () => l(".cliKeymap").getByRole("alert");
    await box.fill("draft remains");
    await open();
    await context.waitFor();
    assert.equal(await context.locator("option").count(), 12);
    assert.equal(await action.inputValue(), "submit");
    await page.getByText("继承全局或内置快捷键").waitFor();
    const baseline = await read();
    await bindings.fill("syntax-error-no-such-key");
    await save.click();
    assert.match(await alert().innerText(), /unknown key|keybinding/i);
    assert.equal(await read(), baseline);

    await bindings.fill("ctrl-c");
    await save.click();
    assert.match(await alert().innerText(), /Ambiguous.*reserved/);
    assert.equal(await read(), baseline);

    await context.selectOption("editor");
    await action.selectOption("move_line_start");
    await bindings.fill("f12\nctrl-x ctrl-s");
    await appendFile(cfg, "\n# externally modified\n");
    const external = await read();
    await save.click();
    assert.match(await alert().innerText(), /CLI 快捷键已变化/);
    assert.equal(await read(), external);
    await button("重新读取 CLI 快捷键").click();
    await bindings.fill("f12\nctrl-x ctrl-s");
    await save.click();
    await saved();
    const bound = await read();
    assert.deepEqual((await map()).editor.move_line_start, [
      "f12",
      "ctrl-x ctrl-s",
    ]);
    assert.equal((await map()).editor.move_line_end, "f10");
    assert(bound.includes("# externally modified"));
    await nativeReadback(home, bound);

    await button("取消绑定").click();
    await saved();
    assert.deepEqual((await map()).editor.move_line_start, []);
    await page.getByText("已取消绑定").waitFor();
    await button("关闭").click();
    assert.equal(await box.inputValue(), "draft remains");
    await box.focus();
    await page.keyboard.press("Control+k");
    await l(".finder input").waitFor();
    assert.equal(await l(".commands").count(), 0);
    await l(".finder input").fill(">");
    await l(".commands").waitFor();
    assert.equal(await l(".commands [data-result]").count(), 6);
    await l(".finder input").fill("");
    await page.keyboard.press("Escape");

    await box.fill("/keymap");
    await box.press("Enter");
    await context.waitFor();
    await button("关闭").click();
    await page.reload();
    await page.getByRole("button", { name: /^设置/ }).first().click();
    await button("外观与交互").click();
    await button("CLI 快捷键").click();
    await context.selectOption("editor");
    await action.selectOption("move_line_start");
    await page.getByText("已取消绑定").waitFor();
    await button("移除覆盖").click();
    await saved();
    assert(!Object.hasOwn((await map()).editor, "move_line_start"));
    assert.equal((await map()).editor.move_line_end, "f10");
    await page.getByText("继承全局或内置快捷键").waitFor();
    console.log(
      "CLI /keymap: 12 contexts, native syntax and conflict rejection, stale version, two bindings, real TUI F12/F10, unbind/reset, and unchanged browser shortcuts OK",
    );
  },
  async ({ home }) => {
    await writeFile(join(home, "config.toml"), original, { mode: 0o600 });
  },
);
