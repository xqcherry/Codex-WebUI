// Read the installed CLI's actual local surface without loading the user's config.
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { mkdtemp, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import { setTimeout as sleep } from "node:timers/promises";
import { codexLauncher } from "../apps/bff/compat.mts";

const args = process.argv.slice(2);
if (args.length !== 0 && (args.length !== 2 || args[0] !== "--check"))
  throw Error("Usage: node scripts/audit-cli.mjs [--check <inventory.json>]");
const exec = promisify(execFile);
const cli = await codexLauncher();
const root = await mkdtemp(join(tmpdir(), "webui-cli-audit-"));
const cwd = join(root, "project");
const env = {
  PATH: process.env.PATH,
  HOME: root,
  CODEX_HOME: root,
  LANG: "C.UTF-8",
  TERM: "xterm-256color",
};
const run = async (file, ...args) =>
  (await exec(file, args, { env, cwd, timeout: 15000 })).stdout;
const tmux = (...args) => run("tmux", "-S", join(root, "tmux.sock"), ...args);
const quote = (s) => "'" + s.replaceAll("'", "'\\''") + "'";
const selected = (pane) => pane.match(/^› \/([\w-]+) {2,}/m)?.[1];
async function inspectTui(name, flags) {
  const command = [cli, "--no-daemon", "--no-alt-screen", ...flags]
    .map(quote)
    .join(" ");
  await tmux("new-session", "-d", "-s", name, "-x", "140", "-y", "45", command);
  const capture = () => tmux("capture-pane", "-pt", name);
  for (let i = 0; i < 60 && !(await capture()).includes("Ask Codex"); i++)
    await sleep(100);
  await tmux("send-keys", "-t", name, "/");
  async function waitSelection(previous) {
    let command;
    for (let i = 0; i < 15; i++) {
      command = selected(await capture());
      if (command && command !== previous) return command;
      await sleep(20);
    }
    return command;
  }
  const seen = new Set();
  let current = await waitSelection();
  if (!current) throw Error("No readable slash command picker: " + name);
  for (let i = 0; i < 200; i++) {
    if (!current || seen.has(current)) {
      if (!current || seen.size < 10)
        throw Error("Incomplete slash scan: " + name);
      await tmux("kill-session", "-t", name);
      return [...seen].sort();
    }
    seen.add(current);
    await tmux("send-keys", "-t", name, "Down");
    current = await waitSelection(current);
  }
  throw Error("Slash picker did not reach an end: " + name);
}
try {
  await mkdir(cwd);
  await writeFile(
    join(root, "config.toml"),
    `
model_provider = "fixture"
[model_providers.fixture]
name = "Fixture"
base_url = "http://127.0.0.1:1/v1"
wire_api = "responses"
request_max_retries = 0
stream_max_retries = 0
`,
  );
  const version = (await run(cli, "--version")).trim();
  const help = await run(cli, "--help");
  const commands = [
    ...help
      .split("Commands:\n")[1]
      .split("\n\n")[0]
      .matchAll(/^ {2}([\w-]+) {2,}/gm),
  ]
    .map((m) => m[1])
    .sort();
  const features = (await run(cli, "features", "list"))
    .trim()
    .split("\n")
    .map((row) => {
      const match = /^(\S+)\s{2,}(.+?)\s{2,}(true|false)$/.exec(row.trim());
      if (!match) throw Error("Unknown feature row: " + row);
      return { name: match[1], stage: match[2], enabled: match[3] === "true" };
    });
  const schemaRoot = join(root, "wire");
  const methods = async (experimental) => {
    const output = join(schemaRoot, experimental ? "gated" : "stable");
    await mkdir(output, { recursive: true });
    await run(
      cli,
      "app-server",
      "generate-json-schema",
      "--out",
      output,
      ...(experimental ? ["--experimental"] : []),
    );
    const { oneOf } = JSON.parse(
      await readFile(join(output, "ClientRequest.json"), "utf8"),
    );
    return oneOf.map((v) => v.properties.method.enum[0]).sort();
  };
  const stable = await methods(false);
  const experimental = (await methods(true)).filter(
    (method) => !stable.includes(method),
  );
  const tui = await inspectTui("defaults", []);
  const toggled = await inspectTui("toggled", [
    "--disable",
    "goals",
    "--disable",
    "fast_mode",
    "--enable",
    "tui_workspace",
    "--enable",
    "multi_agent_v2",
  ]);
  const output = {
    version,
    commands,
    tui,
    alternateFlags: {
      disabled: ["goals", "fast_mode"],
      enabled: ["tui_workspace", "multi_agent_v2"],
      added: toggled.filter((name) => !tui.includes(name)),
      removed: tui.filter((name) => !toggled.includes(name)),
    },
    features,
    protocol: { stable, experimental },
  };
  if (args[0] === "--check") {
    const path = args[1];
    // Keep build labels in inventories for diagnostics, not as a pass criterion.
    const { version: _observed, ...surface } = output;
    const { version: _recorded, ...expected } = JSON.parse(
      await readFile(path, "utf8"),
    );
    assert.deepEqual(surface, expected);
    const matrix = await readFile(
      path.replace(/\.inventory\.json$/, ".md"),
      "utf8",
    );
    const rows = [...matrix.matchAll(/^\| `\/([\w-]+)` \|/gm)]
      .map((m) => m[1])
      .sort();
    assert.deepEqual(
      rows,
      tui,
      "Slash matrix must cover each observed command exactly once",
    );
    console.log(
      `${version}: ${tui.length} slash commands, ${features.length} flags, ${stable.length}/${experimental.length} stable/gated methods; snapshot and matrix match`,
    );
  } else {
    console.log(JSON.stringify(output, null, 2));
  }
} finally {
  await tmux("kill-server").catch(() => {});
  await rm(root, { recursive: true, force: true });
}
