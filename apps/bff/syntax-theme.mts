import { DOMParser } from "@xmldom/xmldom";
import { constants } from "node:fs";
import { open, readdir, readFile, realpath } from "node:fs/promises";
import { join } from "node:path";
import { z } from "zod";
import type {
  SyntaxPalette,
  SyntaxSelection,
} from "../../packages/protocol/src/syntax-theme.mts";
import { configFile, exclusiveConfig } from "./config-file.mts";
import { type connectNative, Problem } from "./native.mts";
import { hash, home } from "./runtime.mts";

const path = "tui.theme";
const dir = join(home, "themes");
const name = z
  .string()
  .min(1)
  .max(100)
  .refine(
    (s) =>
      s === s.trim() &&
      !/[\/\\\x00-\x1f\x7f]/.test(s) &&
      s !== "." &&
      s !== "..",
  );
const version = z.string().regex(/^[a-f0-9]{64}$/);
export const syntaxThemeRequest = z.discriminatedUnion("op", [
  z.strictObject({ op: z.literal("read") }),
  z.strictObject({ op: z.literal("preview"), name: name.nullable(), version }),
  z.strictObject({
    op: z.literal("save"),
    name: name.nullable(),
    version,
    fingerprint: version,
  }),
]);
type Native = Awaited<ReturnType<typeof connectNative>>;
const stale = () => new Problem("语法主题已变化，请重新读取");
const maxBytes = 192 * 1024;
const modelThemes = new Set([
  "ada",
  "babbage",
  "curie",
  "cushman",
  "dali",
  "davinci",
]);
const bundled = new Map<string, SyntaxPalette>(
  Object.entries(
    JSON.parse(
      await readFile(
        new URL(
          "../../packages/protocol/generated/codex-syntax-themes.json",
          import.meta.url,
        ),
        "utf8",
      ),
    ),
  ),
);
const paletteKey = (palette: SyntaxPalette) => hash(JSON.stringify(palette));
const adaptive: SyntaxSelection = {
  name: null,
  light: bundled.get("catppuccin-latte")!,
  dark: bundled.get("catppuccin-mocha")!,
  fingerprint: hash("codex-syntax-adaptive-0.177.4"),
};

/** Parse only the non-executable palette subset of a native TextMate plist. */
export function readTextMatePalette(xml: string): SyntaxPalette {
  xml = xml.replace(
    /<!DOCTYPE\s+plist\s+PUBLIC\s+"-\/\/Apple(?:(?: Computer)?,? Inc\.)?\/\/DTD PLIST 1\.0\/\/EN"\s+"http:\/\/www\.apple\.com\/DTDs\/PropertyList-1\.0\.dtd"\s*>/i,
    "",
  );
  if (
    /<!\s*(DOCTYPE|ENTITY)/i.test(xml) ||
    (xml.match(/</g)?.length ?? 0) > 16000
  )
    throw Error("invalid plist");
  const doc = new DOMParser({
    onError: () => {
      throw Error("invalid plist");
    },
  }).parseFromString(xml, "application/xml");
  type ElementLike = NonNullable<(typeof doc)["documentElement"]>;
  const children = (node: ElementLike | null | undefined) => {
    const list: ElementLike[] = [];
    for (let child = node?.firstChild; child; child = child.nextSibling)
      if (child.nodeType === 1) list.push(child as ElementLike);
    return list;
  };
  function dict(el: ElementLike | undefined) {
    if (el?.tagName !== "dict") throw Error("invalid dict");
    const elements = children(el);
    const values = new Map<string, ElementLike>();
    for (let i = 0; i < elements.length; i += 2) {
      const key = elements[i]?.textContent;
      const value = elements[i + 1];
      if (elements[i].tagName !== "key" || !key || !value || values.has(key))
        throw Error("invalid dict");
      values.set(key, value);
    }
    return values;
  }
  function string(el?: ElementLike) {
    return el?.tagName === "string" ? (el.textContent ?? "").trim() : "";
  }
  const color = (el?: ElementLike) => {
    const value = string(el);
    if (/^#[\da-f]{3}$/i.test(value))
      return "#" + Array.from(value.slice(1), (n) => n + n).join("");
    return /^#(?:[\da-f]{6}|[\da-f]{8})$/i.test(value)
      ? value.slice(0, 7)
      : null;
  };
  const top = children(doc.documentElement);
  if (doc.documentElement?.tagName !== "plist" || top.length !== 1)
    throw Error("invalid plist");
  const rows = dict(top[0]).get("settings");
  if (rows?.tagName !== "array") throw Error("missing settings array");
  const items = children(rows);
  if (!items.length || items.length > 1400)
    throw Error("invalid settings array");
  const palette: SyntaxPalette = { fg: null, bg: null, settings: [] };
  for (const row of items) {
    const entry = dict(row);
    const scope = string(entry.get("scope"));
    const style = dict(entry.get("settings"));
    const foreground = color(style.get("foreground"));
    if (!scope) {
      palette.fg = foreground ?? palette.fg;
      palette.bg = color(style.get("background")) ?? palette.bg;
      continue;
    }
    if (scope.length > 4096 || !/^[a-z\d_.,*\-\s:|()]+$/i.test(scope)) continue;
    const fontStyle = string(style.get("fontStyle"));
    const font =
      style.has("fontStyle") &&
      /^(?:(?:bold|italic|underline|strikethrough)\s*)*$/.test(fontStyle);
    if (foreground || font)
      palette.settings.push({
        scope,
        settings: {
          ...(foreground ? { foreground } : {}),
          ...(font ? { fontStyle } : {}),
        },
      });
  }
  if (!palette.fg && !palette.bg && !palette.settings.length)
    throw Error("missing styles");
  return palette;
}

type Entry = {
  name: string;
  custom: boolean;
  fingerprint: string;
  palette: SyntaxPalette;
};
const base = [...bundled].map(([name, palette]) => ({
  name,
  custom: false,
  fingerprint: paletteKey(palette),
  palette,
}));
const cache = new Map<string, { key: string; value: Entry | undefined }>();
async function catalog() {
  const all = new Map(base.map((p) => [p.name, p]));
  const root = await open(
    dir,
    constants.O_RDONLY | constants.O_DIRECTORY | constants.O_NOFOLLOW,
  ).catch(() => null);
  if (!root) return all;
  try {
    const ref = "/proc/self/fd/" + root.fd;
    const st = await root.stat();
    if (
      st.uid !== process.getuid!() ||
      st.mode & 0o002 ||
      (await realpath(ref)) !== dir
    )
      return all;
    const names = (await readdir(ref))
      .filter((item) => item.endsWith(".tmTheme"))
      .sort()
      .slice(0, 96);
    const keys = new Set(names);
    for (const [file] of cache) if (!keys.has(file)) cache.delete(file);
    for (const file of names) {
      const key = file.slice(0, -8);
      if (
        !name.safeParse(key).success ||
        (bundled.has(key) && !modelThemes.has(key))
      )
        continue;
      // CLI model-named palettes are shadowed even by existing malformed files.
      all.delete(key);
      const handle = await open(
        join(ref, file),
        constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK,
      ).catch(() => null);
      if (!handle) continue;
      try {
        const info = await handle.stat({ bigint: true });
        if (
          !info.isFile() ||
          info.uid !== BigInt(process.getuid!()) ||
          info.size > BigInt(maxBytes)
        )
          continue;
        const stamp = [
          info.dev,
          info.ino,
          info.size,
          info.mtimeNs,
          info.ctimeNs,
        ].join(":");
        let entry = cache.get(file);
        if (entry?.key !== stamp) {
          const buf = Buffer.alloc(Number(info.size) + 1);
          const out = await handle.read({
            buffer: buf,
            length: buf.length,
            position: 0,
          });
          let value: Entry | undefined;
          if (out.bytesRead === Number(info.size)) {
            try {
              const palette = readTextMatePalette(
                new TextDecoder("utf-8", { fatal: true }).decode(
                  buf.subarray(0, out.bytesRead),
                ),
              );
              value = {
                name: key,
                custom: true,
                fingerprint: paletteKey(palette),
                palette,
              };
            } catch {}
          }
          entry = { key: stamp, value };
          cache.set(file, entry);
        }
        if (entry.value) all.set(key, entry.value);
      } finally {
        await handle.close();
      }
    }
    return all;
  } finally {
    await root.close();
  }
}

export async function syntaxThemes(
  native: Native,
  request: z.infer<typeof syntaxThemeRequest>,
  checkSession: () => void,
) {
  if (native.state().version !== "0.177.4")
    throw new Problem("当前 CLI 未验证语法主题");
  async function snapshot() {
    const generation = native.state().generation;
    const file = await configFile();
    const { config, origins, layers } = await native.call("config/read", {
      includeLayers: true,
    });
    const isUser = (value: any) =>
      value?.type === "user" &&
      value.file === file.path &&
      value.profile == null;
    const layer = Array.isArray(layers) && layers.find((l) => isUser(l?.name));
    const selected = z
      .string()
      .max(512)
      .nullish()
      .safeParse(config?.tui?.theme);
    if (
      !selected.success ||
      !config ||
      !origins ||
      typeof layer?.version !== "string"
    )
      throw new Problem("CLI 未公开兼容的语法主题配置");
    const origin = origins[path] ?? origins.tui;
    const locked = !!origin && !isUser(origin.name);
    const all = await catalog();
    if (generation !== native.state().generation) throw stale();
    const configured = selected.data ?? null;
    const choices = [...all.values()]
      .map(({ name, custom, fingerprint }) => ({ name, custom, fingerprint }))
      .sort((a, b) =>
        a.name.toLowerCase().localeCompare(b.name.toLowerCase(), "en"),
      );
    const current: SyntaxSelection =
      (configured ? all.get(configured) : undefined) ?? adaptive;
    return {
      view: {
        configured,
        current,
        choices,
        locked,
        version: hash(
          JSON.stringify([
            generation,
            file.version,
            layer.version,
            configured,
            locked,
            choices,
          ]),
        ),
      },
      all,
      file,
      layer,
      generation,
    };
  }

  if (request.op !== "save") {
    const state = await snapshot();
    checkSession();
    if (request.op === "read") return state.view;
    if (state.view.version !== request.version) throw stale();
    const next = request.name === null ? adaptive : state.all.get(request.name);
    if (!next) throw new Problem("语法主题不存在或已失效");
    return next;
  }
  return exclusiveConfig(async () => {
    const before = await snapshot();
    if (before.view.version !== request.version) throw stale();
    if (before.view.locked) throw new Problem("语法主题受管理员配置覆盖");
    const next =
      request.name === null ? adaptive : before.all.get(request.name);
    if (next?.fingerprint !== request.fingerprint) throw stale();
    checkSession();
    if (before.view.configured === request.name) return before.view;
    const result = await native.call("config/batchWrite", {
      edits: [{ keyPath: path, value: request.name, mergeStrategy: "replace" }],
      filePath: before.file.path,
      expectedVersion: before.layer.version,
      reloadUserConfig: false,
    });
    const after = await snapshot();
    if (
      result?.status !== "ok" ||
      result.filePath !== before.file.path ||
      result.version !== after.layer.version ||
      after.generation !== before.generation ||
      after.view.configured !== request.name ||
      after.view.current.fingerprint !== request.fingerprint
    )
      throw new Problem("请刷新后核对 CLI 语法主题");
    return after.view;
  });
}
