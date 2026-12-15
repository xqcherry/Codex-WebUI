import { mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { isDeepStrictEqual } from "node:util";
import { stringify } from "smol-toml";
import { z } from "zod";
import { withHandle } from "./files.mts";
import { configFile, documentOf } from "./config-file.mts";
import { withImportNative } from "./import-native.mts";
import { Problem, type connectNative } from "./native.mts";
import { hash, secret } from "./runtime.mts";

type Source = "claude-code" | "cursor";
type Native = Awaited<ReturnType<typeof connectNative>>;
type Doc = ReturnType<typeof documentOf>;
const key = (s: string) =>
  !["__proto__", "prototype", "constructor"].includes(s);
const mcpName = z
  .string()
  .regex(/^[a-zA-Z0-9_-]{1,80}$/)
  .refine(key);
export const isSettingsKey = (value: string) =>
  value === "config" || value.startsWith("mcp:");
const changed = () => new Problem("迁移来源或目标已变化，请重新扫描和预览");
const invalidOutput = () => new Problem("CLI 未生成有效的迁移文件");
const target = ".codex/config.toml";
const privateSalt = secret();
const sources = {
  "claude-code": [
    ".claude/settings.json",
    ".claude/settings.local.json",
    ".mcp.json",
  ],
  cursor: [".cursor/cli.json", ".cursor/mcp.json"],
} as const;
const value = z.string().max(32768);
const env = z.record(
  z
    .string()
    .regex(/^[a-zA-Z_][a-zA-Z0-9_]{0,159}$/)
    .refine(key),
  value,
);
const header = z.record(
  z
    .string()
    .regex(/^[a-zA-Z0-9_-]{1,160}$/)
    .refine(key),
  value,
);
const transport = z
  .object({
    command: value.optional(),
    args: z.array(value).max(64).optional(),
    env: env.optional(),
    env_vars: z.array(value).max(64).optional(),
    cwd: value.optional(),
    url: z
      .string()
      .max(8192)
      .refine((text) => {
        const u = URL.parse(text);
        return !!u && ["http:", "https:"].includes(u.protocol);
      })
      .optional(),
    bearer_token_env_var: value.optional(),
    http_headers: header.optional(),
    env_http_headers: header.optional(),
    enabled: z.boolean().optional(),
  })
  .strict()
  .refine(
    (t) =>
      !!t.command !== !!t.url &&
      (t.command
        ? !t.http_headers && !t.env_http_headers && !t.bearer_token_env_var
        : !t.args && !t.env && !t.cwd && !t.env_vars),
  );
const nativeConfig = z
  .object({
    sandbox_mode: z.literal("workspace-write").optional(),
    shell_environment_policy: z
      .object({
        inherit: z.literal("core"),
        set: env,
      })
      .strict()
      .optional(),
  })
  .strict();
const list = z.object({
  items: z
    .array(
      z.object({
        cwd: z.string().nullish(),
        itemType: z.string(),
        description: z.string(),
        details: z
          .object({
            mcpServers: z
              .array(z.object({ name: mcpName }))
              .max(64)
              .default([]),
          })
          .nullable()
          .optional(),
      }),
    )
    .max(32),
});

async function readSource(cwd: string, rel: string) {
  return withHandle(cwd, rel, "preview", async (fd) => {
    const before = await fd.stat({ bigint: true });
    if (before.size > 1048576n) throw invalidOutput();
    const data = Buffer.alloc(Number(before.size));
    const { bytesRead } = await fd.read(data, 0, data.length, 0);
    if (
      bytesRead !== data.length ||
      before.ctimeNs !== (await fd.stat({ bigint: true })).ctimeNs
    )
      throw changed();
    return data;
  }).catch((e) => {
    if (e instanceof Problem && e.message === "文件或目录不存在")
      return undefined;
    throw e;
  });
}

type Item = {
  key: string;
  kind: "CONFIG" | "MCP_SERVER_CONFIG";
  sourcePath: string;
  target: string;
  title?: string;
  conflict: boolean;
  unavailable?: boolean;
};
type Change = { path: string[]; value: string };
type Preview = {
  key: string;
  kind: Item["kind"];
  title?: string;
  sourcePath: string;
  target: string;
  setting?: { fields: { path: string; value?: string }[]; preserved: string[] };
  service?: {
    transport: "http" | "stdio";
    origin?: string;
    credentials: boolean;
  };
};
type Settings = {
  rows: Item[];
  inputs: string;
  config?: z.infer<typeof nativeConfig>;
  servers: Map<string, z.infer<typeof transport>>;
};
const empty = (): Settings => ({ rows: [], inputs: "", servers: new Map() });

async function converted(
  cwd: string,
  origin: Source,
  selection?: string[],
): Promise<Settings> {
  const assets: { path: string; data: Buffer }[] = [];
  for (const path of sources[origin]) {
    const data = await readSource(cwd, path);
    if (data !== undefined) assets.push({ path, data });
  }
  if (!assets.length) return empty();
  const inputs = hash(
    JSON.stringify(
      assets.map((f) => [f.path, hash(f.data.toString("base64"))]),
    ),
  );

  return withImportNative(origin, async (project, cli) => {
    for (const asset of assets) {
      const path = join(project, asset.path);
      await mkdir(dirname(path), { recursive: true, mode: 0o700 });
      await writeFile(path, asset.data, { flag: "wx", mode: 0o600 });
    }
    const discovered = list.safeParse(await cli.detect());
    if (
      !discovered.success ||
      discovered.data.items.some((i) => i.cwd !== project)
    )
      throw invalidOutput();
    const wanted = discovered.data.items.filter((i) =>
      i.itemType === "CONFIG"
        ? !selection || selection.includes("config")
        : i.itemType === "MCP_SERVER_CONFIG" &&
          (!selection || selection.some((k) => k.startsWith("mcp:"))),
    );
    if (!wanted.length) return { ...empty(), inputs };
    const checked = await cli.convert(wanted);
    const doc = documentOf(await readFile(join(project, target), "utf8"));
    const rows: Item[] = [];
    let config: Settings["config"];
    const servers = new Map<string, z.infer<typeof transport>>();
    for (const item of wanted) {
      const kind = item.itemType as Item["kind"];
      const report = checked.itemTypeResults.find((r) => r.itemType === kind);
      if (
        !report ||
        report.failures.length ||
        !report.successes.length ||
        report.successes.some((m) => m.cwd !== project)
      )
        throw invalidOutput();
      const sourcePath = assets
        .filter(({ path }) =>
          kind === "CONFIG" ? !path.endsWith("mcp.json") : true,
        )
        .map(({ path }) => path)
        .join(" · ");
      if (kind === "CONFIG") {
        if (!report.successes.some((m) => m.target === join(project, target)))
          throw invalidOutput();
        const { mcp_servers: _, ...rest } = doc;
        const parsed = nativeConfig.safeParse(rest);
        if (!parsed.success) throw invalidOutput();
        config = parsed.data;
        rows.push({ key: "config", kind, target, sourcePath, conflict: false });
      } else {
        const raw = record(doc.mcp_servers);
        for (const { name } of item.details?.mcpServers ?? []) {
          if (selection && !selection.includes("mcp:" + name)) continue;
          if (!report.successes.some((m) => m.target === name))
            throw invalidOutput();
          const parsed = transport.safeParse(own(raw, name));
          if (parsed.success)
            servers.set(name, { ...parsed.data, enabled: false });
          rows.push({
            key: "mcp:" + name,
            title: name,
            kind,
            target,
            sourcePath,
            conflict: false,
            unavailable: !parsed.success,
          });
        }
      }
    }
    return { rows, config, servers, inputs };
  });
}

function record(value: unknown): Record<string, unknown> | undefined {
  return value &&
    typeof value === "object" &&
    !Array.isArray(value) &&
    (Object.getPrototypeOf(value) === Object.prototype ||
      Object.getPrototypeOf(value) === null)
    ? (value as Record<string, unknown>)
    : undefined;
}
function own(table: Record<string, unknown> | undefined, key: string) {
  return table && Object.hasOwn(table, key) ? table[key] : undefined;
}
function leaves(config: Settings["config"]): Change[] {
  const envSettings = config?.shell_environment_policy;
  const changes: Change[] = config?.sandbox_mode
    ? [{ path: ["sandbox_mode"], value: config.sandbox_mode }]
    : [];
  if (envSettings) {
    changes.push({
      path: ["shell_environment_policy", "inherit"],
      value: envSettings.inherit,
    });
    for (const [key, value] of Object.entries(envSettings.set))
      changes.push({ path: ["shell_environment_policy", "set", key], value });
  }
  return changes;
}

function additions(doc: Doc, changes: Change[]) {
  const add: Change[] = [],
    preserve: Change[] = [];
  for (const change of changes) {
    // Do not replace a key or an incompatible ancestor (e.g. inline scalar).
    let current: Record<string, unknown> | undefined = doc;
    let occupied = false;
    for (const [i, key] of change.path.entries()) {
      const next = own(current, key);
      if (next === undefined) break;
      if (i === change.path.length - 1 || !record(next)) {
        occupied = true;
        break;
      }
      current = record(next);
    }
    (occupied ? preserve : add).push(change);
  }
  return { add, preserve };
}

async function effectiveMcpNames(native: Native, cwd: string) {
  const { config } = await native.call("config/read", {
    cwd,
    includeLayers: false,
  });
  return Object.keys(record(config?.mcp_servers) ?? {});
}

export async function scanSettings(
  native: Native,
  cwd: string,
  origin: Source,
): Promise<Item[]> {
  const data = await converted(cwd, origin);
  if (!data.rows.length) return [];
  const file = await configFile(cwd);
  const doc = documentOf(file.original);
  const services = own(doc, "mcp_servers");
  const inherited = new Set(
    data.servers.size ? await effectiveMcpNames(native, cwd) : [],
  );
  return data.rows.map((row) => ({
    ...row,
    conflict:
      row.kind === "CONFIG"
        ? additions(doc, leaves(data.config)).add.length === 0
        : inherited.has(row.title!) ||
          (services !== undefined && !record(services)) ||
          own(record(services), row.title!) !== undefined,
  }));
}

const invalidMerge = () =>
  new Problem("目标 TOML 格式无法无损追加，已保留原配置");
function same(candidate: string, expected: Doc) {
  try {
    return (
      Buffer.byteLength(candidate) <= 1048576 &&
      isDeepStrictEqual(
        structuredClone(documentOf(candidate)),
        structuredClone(expected),
      )
    );
  } catch {
    return false;
  }
}
function put(doc: Doc, path: string[], value: unknown) {
  let current = doc as Record<string, unknown>;
  for (const part of path.slice(0, -1)) {
    if (own(current, part) === undefined) current[part] = {};
    const next = record(own(current, part));
    if (!next) throw invalidMerge();
    current = next;
  }
  const last = path.at(-1)!;
  if (own(current, last) !== undefined) throw changed();
  current[last] = value;
}
const quoted = (path: string[]) =>
  path
    .map((part) =>
      /^[A-Za-z0-9_-]+$/.test(part) ? part : JSON.stringify(part),
    )
    .join(".");
const append = (body: string, lines: string, eol: string) =>
  body + (body && !body.endsWith("\n") ? eol : "") + (body ? eol : "") + lines;

function addScalar(body: string, change: Change) {
  const { path, value } = change;
  const expected = documentOf(body);
  put(expected, path, value);
  const eol = body.includes("\r\n") ? "\r\n" : "\n";
  const assignment = (parts: string[]) =>
    quoted(parts) + " = " + JSON.stringify(value) + eol;
  const root = assignment(path) + body;
  if (same(root, expected)) return root;
  for (let depth = path.length - 1; depth > 0; depth--) {
    const head = path.slice(0, depth);
    const lines =
      "[" + quoted(head) + "]" + eol + assignment(path.slice(depth));
    const atEnd = append(body, lines, eol);
    if (same(atEnd, expected)) return atEnd;
    for (const hit of body.matchAll(
      /^[ \t]*\[[^\r\n]+\][ \t]*(?:#[^\r\n]*)?\r?\n/gm,
    )) {
      // Parsed compare also rules out header-like text inside a multiline string.
      if (!hit[0].includes(head.at(-1)!)) continue;
      const at = hit.index + hit[0].length;
      const inserted =
        body.slice(0, at) + assignment(path.slice(depth)) + body.slice(at);
      if (same(inserted, expected)) return inserted;
    }
  }
  throw invalidMerge();
}

function addServer(
  body: string,
  id: string,
  server: z.infer<typeof transport>,
) {
  const expected = documentOf(body);
  put(expected, ["mcp_servers", id], server);
  const eol = body.includes("\r\n") ? "\r\n" : "\n";
  const fragment = stringify({ mcp_servers: { [id]: server } }).replace(
    /\n/g,
    eol,
  );
  const result = append(body, fragment, eol);
  if (!same(result, expected)) throw invalidMerge();
  return result;
}

function contains(actual: unknown, expected: unknown): boolean {
  if (Array.isArray(expected)) return isDeepStrictEqual(actual, expected);
  const table = record(expected),
    value = record(actual);
  if (table)
    return (
      !!value &&
      Object.entries(table).every(([k, v]) => contains(own(value, k), v))
    );
  return actual === expected;
}

export async function prepareSettings(
  native: Native,
  cwd: string,
  origin: Source,
  keys: string[],
) {
  const data = await converted(cwd, origin, keys);
  const file = await configFile(cwd);
  const doc = documentOf(file.original);
  const versions = native.state().generation;
  const occupied = new Set(
    data.servers.size ? await effectiveMcpNames(native, cwd) : [],
  );
  const rows: Preview[] = [];
  const expectedDoc = documentOf(null);
  let next = file.original ?? "";
  for (const key of keys) {
    const row = data.rows.find((r) => r.key === key);
    if (!row || row.unavailable) throw changed();
    if (row.kind === "CONFIG") {
      const { add, preserve } = additions(doc, leaves(data.config));
      if (!add.length) throw changed();
      for (const change of add) {
        next = addScalar(next, change);
        put(expectedDoc, change.path, change.value);
      }
      rows.push({
        ...row,
        setting: {
          fields: add.map(({ path, value }) => ({
            path: path.join("."),
            value: path[1] === "set" ? undefined : value,
          })),
          preserved: preserve.map(({ path }) => path.join(".")),
        },
      });
    } else {
      const id = row.title!;
      const server = data.servers.get(id);
      if (!server || occupied.has(id)) throw changed();
      next = addServer(next, id, server);
      // The CLI may normalize optional fields. Validate the persisted lockout
      // and transport, and the file transaction checks all bytes separately.
      put(expectedDoc, ["mcp_servers", id], {
        enabled: false,
        ...(server.url ? { url: server.url } : { command: server.command }),
      });
      const parsed = server.url ? URL.parse(server.url) : undefined;
      rows.push({
        ...row,
        service: {
          transport: server.url ? "http" : "stdio",
          origin: parsed?.origin,
          credentials: !!(
            server.bearer_token_env_var ||
            server.http_headers ||
            server.env_http_headers ||
            server.env ||
            server.env_vars ||
            parsed?.username ||
            parsed?.password ||
            parsed?.search
          ),
        },
      });
    }
  }
  return {
    rows,
    expected: hash(
      JSON.stringify([privateSalt, file.version, versions, data.inputs, next]),
    ),
    async apply() {
      if (native.state().generation !== versions) throw changed();
      const ids = rows
        .filter((row) => row.kind === "MCP_SERVER_CONFIG")
        .map((row) => row.title!);
      if (ids.length) {
        const names = new Set(await effectiveMcpNames(native, cwd));
        if (
          ids.some((id) => names.has(id)) ||
          native.state().generation !== versions
        )
          throw changed();
      }
      await file.commit(next, async () => {
        if (native.state().generation !== versions) throw changed();
        const { config, layers } = await native.call("config/read", {
          cwd,
          includeLayers: true,
        });
        const layer = layers?.find(
          (layer: any) =>
            layer.name?.type === "project" &&
            layer.name.dotCodexFolder === dirname(file.path),
        );
        if (!layer || layer.disabledReason || !contains(config, expectedDoc))
          throw invalidMerge();
      });
      return rows.map(({ key, target }) => ({ key, target, done: true }));
    },
  };
}
