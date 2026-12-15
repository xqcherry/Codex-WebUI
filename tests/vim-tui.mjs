// Isolated native composer: config defaults enter Insert, /vim toggles
// modal editing for the running session without rewriting the default.
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import { setTimeout as sleep } from "node:timers/promises";
import { codexLauncher } from "../apps/bff/compat.mts";

const exec = promisify(execFile);
const cli = await codexLauncher();
assert.equal(
  (await exec(cli, ["--version"])).stdout.trim(),
  "codex-cli 0.177.4",
);
const root = await mkdtemp(join(tmpdir(), "webui-vim-tui-"));
const cwd = join(root, "project");
await mkdir(cwd);
const config = join(root, "config.toml");
const raw = `model_provider = "fixture"
model = "offline"
[model_providers.fixture]
name = "No inference expected"
base_url = "http://127.0.0.1:1/v1"
wire_api = "responses"
[tui]
vim_mode_default = true
screen_reader_detection_done = true
`;
await writeFile(config, raw, { mode: 0o600 });
const env = {
  HOME: root,
  CODEX_HOME: root,
  TERM: "xterm-256color",
  LANG: "C.UTF-8",
  PATH: process.env.PATH,
};
const tmux = async (...args) =>
  (await exec("tmux", ["-S", join(root, "t"), ...args], { cwd, env })).stdout;
const keys = (...args) => tmux("send-keys", "-t", "vim", ...args);
const pane = () => tmux("capture-pane", "-pt", "vim");
async function waitFor(pred) {
  for (let i = 0; i < 90; i++) {
    const output = await pane();
    if (pred(output)) return;
    await sleep(100);
  }
  throw Error(await pane());
}
async function toggle() {
  await keys("-l", "/vim");
  await waitFor((out) => out.includes("› /vim"));
  await sleep(250);
  await keys("Enter");
}
try {
  const quotedCli = "'" + cli.replaceAll("'", "'\\''") + "'";
  await tmux(
    "new-session",
    "-d",
    "-s",
    "vim",
    "-x",
    "115",
    "-y",
    "42",
    quotedCli + " --no-daemon --no-alt-screen",
  );
  await waitFor((out) => out.includes("Ask Codex") && /\bINSERT\b/.test(out));
  await keys("-l", "one two three");
  await waitFor((out) => out.includes("› one two three"));
  await sleep(200);
  await keys("Escape");
  await waitFor((out) => /\bNORMAL\b/.test(out));
  await keys("0", "d", "w");
  await waitFor((out) => out.includes("› two three"));
  await keys("u");
  await waitFor((out) => out.includes("› one two three"));
  await keys("d", "d");
  await waitFor((out) => out.includes("Ask Codex") && /\bNORMAL\b/.test(out));
  await toggle();
  await waitFor((out) => out.includes("Vim mode disabled."));
  await toggle();
  await waitFor(
    (out) => out.includes("Vim mode enabled.") && /\bNORMAL\b/.test(out),
  );
  assert.equal(await readFile(config, "utf8"), raw);
  console.log(
    "Native CLI /vim: default Insert, Escape, dw and undo, Normal on explicit enable, and unchanged settings OK",
  );
} finally {
  await tmux("kill-server").catch(() => {});
  await rm(root, { recursive: true, force: true });
}
