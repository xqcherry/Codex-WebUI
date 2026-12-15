// Compare WebUI commands with the installed CLI's native /presets sources.
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import { setTimeout as sleep } from "node:timers/promises";
import { codexLauncher } from "../apps/bff/compat.mts";
import {
  formatStatusLinePreset,
  formatTitlePreset,
} from "../packages/protocol/src/layout-preset.mts";
import { defaultStatusLine } from "../packages/protocol/src/status-line-items.mts";
import { defaultTitle } from "../packages/protocol/src/title-items.mts";

const codex = await codexLauncher();
const exec = promisify(execFile);
const { stdout } = await exec(codex, ["--version"]);
assert.equal(stdout.trim(), "codex-cli 0.177.4");
const root = await mkdtemp(join(tmpdir(), "webui-layout-tui-"));
const project = join(root, "layout-fixture");
await mkdir(project, { mode: 0o700 });
await exec("git", ["init", "-q", "--template=", project], {
  env: { HOME: root, PATH: process.env.PATH, GIT_CONFIG_NOSYSTEM: "1" },
});
const shellQuote = (x) => "'" + x.replaceAll("'", "'\\''") + "'";

async function check(name, title, status, colors, config = "") {
  const home = join(root, name);
  await mkdir(home, { mode: 0o700 });
  const env = {
    HOME: home,
    CODEX_HOME: home,
    PATH: process.env.PATH,
    TERM: "xterm-256color",
    LANG: "C.UTF-8",
  };
  const tmux = async (...args) =>
    (
      await exec("tmux", ["-S", join(home, "t"), ...args], {
        env,
        cwd: project,
      })
    ).stdout;
  const keys = (...args) => tmux("send-keys", "-t", "layout", ...args);
  const pane = () => tmux("capture-pane", "-pt", "layout");
  async function waitFor(predicate) {
    for (let i = 0; i < 100; i++) {
      const output = await pane();
      if (predicate(output)) return output;
      await sleep(100);
    }
    throw Error(await pane());
  }
  const recallTitle = formatTitlePreset(["app-name", "project-name"]);
  const recallStatus = formatStatusLinePreset(
    ["project-name", "codex-version"],
    false,
  );
  await writeFile(
    join(home, "config.toml"),
    `model_provider = "fixture"
model = "m0-offline"
[model_providers.fixture]
name = "No inference expected"
base_url = "http://127.0.0.1:1/v1"
wire_api = "responses"
request_max_retries = 0
stream_max_retries = 0
[tui]
${config}
[tui.presets.4]
input = ${JSON.stringify(recallTitle)}
[tui.presets.5]
input = ${JSON.stringify(recallStatus)}
[projects.${JSON.stringify(project)}]
trust_level = "trusted"
`,
    { mode: 0o600 },
  );
  async function open() {
    await sleep(250);
    await keys("-l", "/presets");
    await waitFor((p) => /› \/presets/.test(p));
    await sleep(250);
    await keys("Enter");
    await waitFor((p) => /\bPresets\b/.test(p) && p.includes(recallTitle));
  }
  try {
    await tmux(
      "new-session",
      "-d",
      "-s",
      "layout",
      "-x",
      "132",
      "-y",
      "42",
      shellQuote(codex) + " --no-daemon --no-alt-screen",
    );
    await waitFor((p) => /Ask Codex|To get started/.test(p));
    await open();
    await keys("s");
    const captured = await waitFor((p) =>
      p.includes("Start preset from current settings"),
    );
    const lines = captured.split("\n");
    for (const [label, expected] of [
      ["Current terminal title", formatTitlePreset(title)],
      ["Current status line", formatStatusLinePreset(status, colors)],
    ]) {
      const entry = lines.find((line) => line.includes(label));
      assert.equal(entry?.split(label)[1].trim(), expected);
    }
    if (name === "empty") {
      await keys("Escape");
      await waitFor((p) => !p.includes("Start preset from current settings"));
      if (!(await pane()).includes(recallTitle)) await open();
      await keys("4");
      await waitFor((p) => !p.includes(recallTitle));
      let paneTitle = "";
      for (let i = 0; i < 30; i++) {
        paneTitle = (
          await tmux("display-message", "-pt", "layout", "#{pane_title}")
        ).trim();
        if (paneTitle === "codex | layout-fixture") break;
        await sleep(100);
      }
      assert.equal(paneTitle, "codex | layout-fixture");
      await open();
      await keys("5");
      await waitFor((p) => /layout-fixture\s+.*0\.177\.4/.test(p));
    }
  } finally {
    await tmux("kill-server").catch(() => {});
  }
}
try {
  await check("default", defaultTitle, defaultStatusLine, true);
  await check(
    "empty",
    [],
    [],
    false,
    "terminal_title = []\nstatus_line = []\nstatus_line_use_colors = false",
  );
  console.log(
    "Native TUI /presets: default and empty commands match; generated slots update terminal title and status line",
  );
} finally {
  await rm(root, { recursive: true, force: true });
}
