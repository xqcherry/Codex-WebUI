import { z } from "zod";
import { isDeepStrictEqual } from "node:util";
import { configFile, exclusiveConfig, documentOf } from "./config-file.mts";
import { hash, home } from "./runtime.mts";
import { authorized } from "./projects.mts";
import { Problem, type connectNative } from "./native.mts";

const cwd = z.string().min(1).optional(),
  token = z.string().length(64);
export const extensionRequest = z.discriminatedUnion("op", [
  z.strictObject({ cwd, op: z.literal("read") }),
  z.strictObject({ cwd, op: z.literal("detail"), id: token }),
  z.strictObject({
    cwd,
    op: z.literal("toggle"),
    id: token,
    expected: token.optional(),
    enabled: z.boolean(),
  }),
]);
type Native = Awaited<ReturnType<typeof connectNative>>;
type Item = {
  kind: "hook" | "plugin";
  id: string;
  key: string;
  label: string;
  detail: string;
  source: string;
  enabled: boolean;
  managed: boolean;
  trust?: string;
  execution?: string;
};
const hook = z.object({
  key: z.string(),
  eventName: z.string(),
  handlerType: z.string(),
  command: z.string().optional(),
  server: z.string().optional(),
  tool: z.string().optional(),
  matcher: z.string().nullish(),
  timeoutSec: z.number().optional(),
  source: z.string(),
  enabled: z.boolean(),
  currentHash: z.string(),
  isManaged: z.boolean(),
  trustStatus: z.string(),
});
const plugin = z.object({
  id: z.string(),
  name: z.string(),
  installed: z.boolean(),
  enabled: z.boolean(),
  localVersion: z.string().nullable(),
  installPolicy: z.string(),
  source: z.object({ type: z.string() }),
});
async function inventory(native: Native, path: string) {
  const entries: Item[] = [];
  const errors: string[] = [];
  const h = await native.call("hooks/list", { cwds: [path] }).catch(() => null);
  const row = h?.data?.find((r: { cwd: string }) => r.cwd === path);
  if (!row) errors.push("CLI 未返回此目录的 Hooks");
  else {
    if (row.errors?.length || row.warnings?.length)
      errors.push("部分 Hooks 配置存在错误或警告");
    for (const item of z.array(hook).parse(row.hooks)) {
      entries.push({
        kind: "hook",
        id: hash(JSON.stringify([path, item.key, item.currentHash])),
        key: item.key,
        label: item.eventName,
        detail: item.handlerType,
        execution: [
          item.matcher && "匹配：" + item.matcher,
          item.timeoutSec && "超时：" + item.timeoutSec + " 秒",
          item.handlerType === "command"
            ? item.command
            : item.handlerType === "mcpTool"
              ? [item.server, item.tool].join(" / ")
              : null,
        ]
          .filter(Boolean)
          .join("\n"),
        source: item.source,
        enabled: item.enabled,
        managed: item.isManaged || !["user", "project"].includes(item.source),
        trust: item.trustStatus,
      });
    }
  }
  // Only local installed inventory, never query a remote marketplace.
  const p = await native
    .call("plugin/installed", { cwds: [home] })
    .catch(() => null);
  if (!p) errors.push("CLI 未返回本机扩展目录");
  else {
    if (p.marketplaceLoadErrors?.length) errors.push("部分扩展目录加载失败");
    for (const market of p.marketplaces) {
      for (const item of z.array(plugin).parse(market.plugins)) {
        if (!item.installed) continue;
        entries.push({
          kind: "plugin",
          id: hash(JSON.stringify([market.name, item.id, item.localVersion])),
          key: item.id,
          label: item.name,
          detail: item.localVersion ?? "本机版本",
          source: market.name,
          enabled: item.enabled,
          managed:
            item.installPolicy !== "AVAILABLE" ||
            item.source.type !== "local" ||
            !market.path,
        });
      }
    }
  }
  return { entries, errors };
}

function toggle(original: string | null, item: Item, enabled: boolean) {
  const key = item.key;
  if (
    !key ||
    /[\x00-\x1f]/.test(key) ||
    ["__proto__", "constructor", "prototype"].includes(key)
  )
    throw new Problem("扩展标识不受支持");
  const doc = documentOf(original);
  const prefix = item.kind === "hook" ? "hooks.state" : "plugins";
  let table = doc;
  for (const section of [...prefix.split("."), key]) {
    if (!Object.hasOwn(table, section)) table[section] = {};
    const child = table[section];
    if (!child || typeof child !== "object" || Array.isArray(child))
      throw new Problem("配置结构不受支持");
    table = child as typeof doc;
  }
  const text = original ?? "",
    eol = text.includes("\r\n") ? "\r\n" : "\n";
  const header = "[" + prefix + "." + JSON.stringify(key) + "]";
  const lines = text.split(eol);
  const index = lines.findIndex(
    (line) =>
      line.trim() === header ||
      (!key.includes("'") && line.trim() === "[" + prefix + ".'" + key + "']"),
  );
  if (index === -1) lines.push(header, "enabled = " + enabled, "");
  else if (table.enabled === undefined)
    lines.splice(index + 1, 0, "enabled = " + enabled);
  else {
    const line = lines.findIndex(
      (v, i) => i > index && /^\s*enabled\s*=\s*(true|false)\s*(#.*)?$/.test(v),
    );
    if (line < 0) throw new Problem("未找到可更新的启用状态");
    lines[line] = lines[line].replace(/true|false/, String(enabled));
  }
  table.enabled = enabled;
  const next = lines.join(eol);
  if (
    Buffer.byteLength(next) > 1048576 ||
    !isDeepStrictEqual(structuredClone(doc), structuredClone(documentOf(next)))
  )
    throw new Problem("扩展配置无法无损更新");
  return next;
}
export async function extensions(
  native: Native,
  a: z.infer<typeof extensionRequest>,
) {
  const path = a.cwd ? await authorized(a.cwd) : home;
  const { entries, errors } = await inventory(native, path);
  if (a.op === "read")
    return {
      entries: entries.map(({ key, execution, ...item }) => item),
      errors,
    };
  const item = entries.find((i) => i.id === a.id);
  if (a.op === "detail") {
    if (!item || item.kind !== "hook") throw new Problem("Hook 已变化，请刷新");
    return { execution: item.execution };
  }
  if (!item || item.managed || item.enabled === a.enabled)
    throw new Problem("条目已变化或由策略管理，请刷新");
  const f = await configFile();
  const next = toggle(f.original, item, a.enabled);
  const expected = hash(JSON.stringify([f.version, item, next]));
  if (!a.expected)
    return {
      expected,
      label: item.label,
      detail: item.detail,
      key: item.key,
      path: f.path,
    };
  if (expected !== a.expected)
    throw new Problem("扩展或配置已变化，请重新核对");
  return exclusiveConfig(async () => {
    await f.commit(next, async () => {
      const row = (await inventory(native, path)).entries.find(
        (i) => i.id === a.id,
      );
      if (!row || row.enabled !== a.enabled || row.trust !== item.trust)
        throw new Error();
    });
    return { done: true };
  });
}
