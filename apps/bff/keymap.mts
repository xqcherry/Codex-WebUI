import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { stripVTControlCharacters } from "node:util";
import { spawn } from "node-pty";
import { stringify } from "smol-toml";
import { z } from "zod";
import catalog from "../../packages/protocol/generated/codex-tui-keymap.json" with { type: "json" };
import { codexLauncher } from "./compat.mts";
import { configFile, documentOf, exclusiveConfig } from "./config-file.mts";
import { Problem, type connectNative } from "./native.mts";
import { hash } from "./runtime.mts";

const key = "tui.keymap";
const cliVersion = "0.177.4";
const contexts = Object.entries(catalog);
const binding = z
  .string()
  .trim()
  .min(1)
  .max(80)
  .regex(/^[^\p{Cc}\p{Cf}]+$/u);
const configured = z.union([z.string(), z.array(z.string())]).nullish();
const stale = () => new Problem("CLI 快捷键已变化，请重新读取");
const unavailable = () => new Problem("CLI 未公开兼容的快捷键配置");
export const keymapRequest = z.discriminatedUnion("op", [
  z.strictObject({ op: z.literal("read") }),
  z.strictObject({
    op: z.literal("save"),
    context: z.string(),
    action: z.string(),
    bindings: z.array(binding).max(16).nullable(),
    version: z.string().regex(/^[a-f\d]{64}$/),
  }),
]);

function bindingAt(tree: unknown, context: string, action: string) {
  const raw = (tree as any)?.[context]?.[action];
  const value = configured.safeParse(raw);
  if (!value.success) throw unavailable();
  return value.data == null
    ? null
    : typeof value.data === "string"
      ? [value.data]
      : value.data;
}

function same(a: string[] | null, b: string[] | null) {
  return JSON.stringify(a) === JSON.stringify(b);
}

// Resolve the real TUI startup keymap, not just the TOML schema. Each process
// sees only the candidate keymap, an empty HOME and a loopback-only provider.
// Never send keystrokes or start a turn. Wait for exit before deleting HOME.
async function validate(
  entries: Record<string, Record<string, string[]>>,
  checkSession: () => void,
) {
  const cli = await codexLauncher();
  const root = await mkdtemp(join(tmpdir(), "webui-keymap-"));
  try {
    for (const workspace of [false, true]) {
      checkSession();
      await writeFile(
        join(root, "config.toml"),
        stringify({
          model_provider: "fixture",
          model: "offline",
          check_for_update_on_startup: false,
          model_providers: {
            fixture: {
              name: "Keymap validation",
              base_url: "http://127.0.0.1:1/v1",
              wire_api: "responses",
            },
          },
          features: { tui_workspace: workspace },
          tui: {
            screen_reader_detection_done: true,
            fullscreen_transcript: workspace,
            alternate_screen: workspace ? "always" : "never",
            keymap: entries,
          },
        }),
        { mode: 0o600 },
      );
      const terminal = spawn(cli, ["--no-daemon"], {
        cwd: root,
        cols: 120,
        rows: 40,
        env: {
          HOME: root,
          CODEX_HOME: root,
          XDG_CONFIG_HOME: root,
          XDG_DATA_HOME: root,
          XDG_CACHE_HOME: root,
          XDG_STATE_HOME: root,
          TERM: "xterm-256color",
          LANG: "C.UTF-8",
          PATH: process.env.PATH ?? "",
          HTTP_PROXY: "http://127.0.0.1:1",
          HTTPS_PROXY: "http://127.0.0.1:1",
          ALL_PROXY: "http://127.0.0.1:1",
        },
      });
      await new Promise<void>((resolve, reject) => {
        let output = "",
          ready = false,
          killed = false;
        function stop() {
          if (killed) return;
          killed = true;
          try {
            terminal.kill("SIGKILL");
          } catch {}
        }
        const timer = setTimeout(stop, 5000);
        terminal.onData((chunk) => {
          output = (output + chunk).slice(-32768);
          const plain = stripVTControlCharacters(output);
          if (
            plain.includes("OpenAI Codex (v" + cliVersion + ")") &&
            plain.includes("Ask Codex to do anything")
          ) {
            ready = true;
            stop();
          }
        });
        terminal.onExit(({ exitCode }) => {
          clearTimeout(timer);
          if (ready) return resolve();
          const plain = stripVTControlCharacters(output);
          const err = plain.match(/^Error: ([^\r\n]+)/m)?.[1];
          if (
            exitCode !== 0 &&
            err &&
            /keybinding|keymap|bindings:/.test(err)
          ) {
            // Surface only the native validation error, without runner paths
            // or other startup output. React renders this as plain text.
            reject(
              new Problem(
                err
                  .replace(/[^\p{L}\p{N}\p{P}\p{S} ]/gu, "")
                  .replace(/ Set (?:a different|unique) key.*$/, "")
                  .slice(0, 450),
              ),
            );
          } else reject(new Problem("CLI 快捷键校验未完成，配置未更改"));
        });
      });
    }
  } finally {
    await rm(root, { recursive: true, force: true });
  }
}

export async function keymapSettings(
  native: Awaited<ReturnType<typeof connectNative>>,
  a: z.infer<typeof keymapRequest>,
  checkSession: () => void,
) {
  if (native.state().version !== cliVersion)
    throw new Problem("当前 CLI 未验证快捷键设置");
  async function snapshot() {
    const generation = native.state().generation;
    const file = await configFile();
    const { config, origins, layers } = await native.call("config/read", {
      includeLayers: true,
    });
    const isUser = (name: any) =>
      name?.type === "user" && name.file === file.path && name.profile == null;
    const layer =
      Array.isArray(layers) && layers.find((row) => isUser(row?.name));
    if (!config || !origins || typeof layer?.version !== "string")
      throw unavailable();
    const user = (documentOf(file.original).tui as any)?.keymap;
    const groups = contexts.map(([context, actions]) => ({
      context,
      actions: actions.map((action) => {
        const path = key + "." + context;
        const origin =
          origins[path + "." + action] ??
          origins[path] ??
          origins[key] ??
          origins.tui;
        const local = bindingAt(user, context, action);
        const value = bindingAt(config.tui?.keymap, context, action);
        // A user override must appear in config/read unless a higher layer
        // owns it. Do not proceed if this CLI stopped exposing the keymap.
        const locked = !!origin && !isUser(origin.name);
        if (local !== null && value === null && !locked) throw unavailable();
        return { action, local, value, locked };
      }),
    }));
    if (generation !== native.state().generation) throw stale();
    return {
      generation,
      file,
      layer,
      view: {
        groups,
        version: hash(
          JSON.stringify([generation, file.version, layer.version, groups]),
        ),
      },
    };
  }

  if (a.op === "read") {
    const { view } = await snapshot();
    checkSession();
    return view;
  }

  if (
    !Object.hasOwn(catalog, a.context) ||
    !catalog[a.context as keyof typeof catalog].includes(a.action)
  )
    throw new Problem("CLI 快捷键动作无效");

  return exclusiveConfig(async () => {
    const before = await snapshot();
    if (a.version !== before.view.version) throw stale();
    const group = before.view.groups.find((row) => row.context === a.context)!;
    const row = group.actions.find((item) => item.action === a.action)!;
    if (row.locked) throw new Problem("该快捷键由其他配置层控制");
    checkSession();
    if (same(row.local, a.bindings)) return before.view;

    const candidate: Record<string, Record<string, string[]>> = {};
    for (const group of before.view.groups) {
      const entries: Record<string, string[]> = {};
      for (const item of group.actions) {
        const value =
          group.context === a.context && item.action === a.action
            ? a.bindings
            : item.value;
        if (value !== null) entries[item.action] = value;
      }
      if (Object.keys(entries).length) candidate[group.context] = entries;
    }
    await validate(candidate, checkSession);

    const current = await snapshot();
    if (a.version !== current.view.version) throw stale();
    checkSession();
    const written = await native.call("config/batchWrite", {
      edits: [
        {
          keyPath: key + "." + a.context + "." + a.action,
          mergeStrategy: "replace",
          value: a.bindings?.length === 1 ? a.bindings[0] : a.bindings,
        },
      ],
      filePath: before.file.path,
      expectedVersion: before.layer.version,
      reloadUserConfig: false,
    });
    const after = await snapshot();
    const updated = after.view.groups
      .find((group) => group.context === a.context)!
      .actions.find((item) => item.action === a.action)!;
    if (
      written?.status !== "ok" ||
      written.filePath !== before.file.path ||
      written.version !== after.layer.version ||
      after.generation !== before.generation ||
      !same(updated.local, a.bindings)
    )
      throw new Problem("请刷新后核对 CLI 快捷键");
    return after.view;
  });
}
