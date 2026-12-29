import {
  createIssue,
  type AppIssue,
} from "../../packages/protocol/src/issues.mts";
import { legacyMessage } from "./problem.mts";
import { z } from "zod";
import { isDeepStrictEqual } from "node:util";
import { configFile, exclusiveConfig, documentOf } from "./config-file.mts";
import { hash, home } from "./runtime.mts";
import { authorized } from "./projects.mts";
import { Problem, type connectNative } from "./native.mts";
import { join } from "node:path";

const cwd = z.string().min(1).optional(),
  token = z.string().length(64);
export const extensionRequest = z.discriminatedUnion("op", [
  z.strictObject({ cwd, op: z.literal("read") }),
  z.strictObject({ cwd, op: z.literal("detail"), id: token }),
  z.strictObject({
    cwd,
    op: z.literal("trust"),
    id: token,
    expected: token.optional(),
    trusted: z.boolean(),
  }),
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
  currentHash?: string;
  sourcePath?: string;
  trustMutable?: boolean;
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
  sourcePath: z.string().optional(),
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
  const issues: AppIssue[] = [];
  const h = await native.call("hooks/list", { cwds: [path] }).catch(() => null);
  const row = h?.data?.find((r: { cwd: string }) => r.cwd === path);
  if (!row) issues.push(createIssue("integration.hooksMissing"));
  else {
    if (row.errors?.length || row.warnings?.length)
      issues.push(createIssue("integration.hooksPartial"));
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
        currentHash: item.currentHash,
        sourcePath: item.sourcePath,
        trustMutable:
          !item.isManaged &&
          ((item.source === "project" &&
            item.sourcePath === join(path, ".codex/hooks.json")) ||
            (item.source === "user" &&
              item.sourcePath === join(home, "hooks.json"))),
      });
    }
  }
  // Only local installed inventory, never query a remote marketplace.
  const p = await native
    .call("plugin/installed", { cwds: [home] })
    .catch(() => null);
  if (!p) issues.push(createIssue("integration.catalogMissing"));
  else {
    if (p.marketplaceLoadErrors?.length)
      issues.push(createIssue("integration.catalogPartial"));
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
  return { entries, issues };
}

function toggle(original: string | null, item: Item, enabled: boolean) {
  const key = item.key;
  if (
    !key ||
    /[\x00-\x1f]/.test(key) ||
    ["__proto__", "constructor", "prototype"].includes(key)
  )
    throw new Problem("integration.extensionId");
  const doc = documentOf(original);
  const prefix = item.kind === "hook" ? "hooks.state" : "plugins";
  let table = doc;
  for (const section of [...prefix.split("."), key]) {
    if (!Object.hasOwn(table, section)) table[section] = {};
    const child = table[section];
    if (!child || typeof child !== "object" || Array.isArray(child))
      throw new Problem("config.shapeUnsupported");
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
    if (line < 0) throw new Problem("integration.toggleMissing");
    lines[line] = lines[line].replace(/true|false/, String(enabled));
  }
  table.enabled = enabled;
  const next = lines.join(eol);
  if (
    Buffer.byteLength(next) > 1048576 ||
    !isDeepStrictEqual(structuredClone(doc), structuredClone(documentOf(next)))
  )
    throw new Problem("integration.extensionFormat");
  return next;
}

function changeTrust(original: string | null, item: Item, trusted: boolean) {
  const key = item.key;
  const digest = item.currentHash;
  if (
    !item.trustMutable ||
    !item.sourcePath ||
    !key.startsWith(item.sourcePath + ":") ||
    /[\x00-\x1f\x7f]/.test(key) ||
    !digest ||
    !/^sha256:[a-f0-9]{64}$/.test(digest)
  )
    throw new Problem("integration.hookManaged");
  const doc = documentOf(original);
  let table = doc;
  for (const part of ["hooks", "state", key]) {
    if (!Object.hasOwn(table, part)) table[part] = {};
    const child = table[part];
    if (!child || typeof child !== "object" || Array.isArray(child))
      throw new Problem("config.shapeUnsupported");
    table = child as typeof doc;
  }
  const hadHash = Object.hasOwn(table, "trusted_hash");
  if (!trusted && !hadHash) throw new Problem("integration.hookTrustMissing");
  const text = original ?? "";
  const eol = text.includes("\r\n") ? "\r\n" : "\n";
  const lines = text.split(eol);
  const header = "[hooks.state." + JSON.stringify(key) + "]";
  const single = "[hooks.state.'" + key + "']";
  const keyHeader = (line: string, value: string) =>
    line.trimStart().startsWith(value) &&
    /^(?:\s*#.*|\s*)$/.test(line.trimStart().slice(value.length));
  const index = lines.findIndex(
    (line) =>
      keyHeader(line, header) ||
      (!key.includes("'") && keyHeader(line, single)),
  );
  const value = "trusted_hash = " + JSON.stringify(digest);
  if (hadHash) {
    const assignment =
      /^(\s*(?:trusted_hash|"trusted_hash"|'trusted_hash')\s*=\s*)(?:"[a-z0-9:]+"|'[a-z0-9:]+')(\s*(?:#.*)?)$/;
    let line = index + 1;
    while (index >= 0 && line < lines.length && !/^\s*\[/.test(lines[line])) {
      if (assignment.test(lines[line])) break;
      line++;
    }
    const hit = index < 0 ? null : assignment.exec(lines[line] ?? "");
    if (!hit) throw new Problem("integration.hookTrustFormat");
    if (trusted) lines[line] = hit[1] + JSON.stringify(digest) + hit[2];
    else lines[line] = hit[2].trimStart();
  } else if (index < 0) lines.push(header, value, "");
  else lines.splice(index + 1, 0, value);
  if (trusted) table.trusted_hash = digest;
  else delete table.trusted_hash;
  const next = lines.join(eol);
  if (
    Buffer.byteLength(next) > 1048576 ||
    !isDeepStrictEqual(structuredClone(doc), structuredClone(documentOf(next)))
  )
    throw new Problem("integration.extensionFormat");
  return next;
}

export async function extensions(
  native: Native,
  a: z.infer<typeof extensionRequest>,
  beforeCommit?: (scope: "user" | "project") => (() => void) | void,
) {
  const path = a.cwd ? await authorized(a.cwd) : home;
  const { entries, issues } = await inventory(native, path);
  if (a.op === "read")
    return {
      entries: entries.map(
        ({ key, execution, sourcePath, currentHash, ...item }) => item,
      ),
      issues,
      errors: issues.map(legacyMessage),
    };
  const item = entries.find((i) => i.id === a.id);
  if (a.op === "detail") {
    if (!item || item.kind !== "hook")
      throw new Problem("integration.hookChanged");
    return { execution: item.execution };
  }
  if (a.op === "trust") {
    const generation = native.state().generation;
    if (
      !item ||
      !item.trustMutable ||
      !["trusted", "untrusted", "modified"].includes(item.trust ?? "") ||
      (a.trusted && item.trust === "trusted")
    )
      throw new Problem("integration.hookChanged");
    const f = await configFile();
    const next = changeTrust(f.original, item, a.trusted);
    const expected = hash(
      JSON.stringify([generation, f.version, item, a.trusted, next]),
    );
    if (!a.expected)
      return {
        expected,
        label: item.label,
        key: item.key,
        path: f.path,
        execution: item.execution,
        sourcePath: item.sourcePath,
      };
    if (expected !== a.expected)
      throw new Problem("integration.extensionChanged");
    return exclusiveConfig(async () => {
      const actual = (await inventory(native, path)).entries.find(
        (i) => i.id === a.id,
      );
      if (
        !isDeepStrictEqual(item, actual) ||
        native.state().generation !== generation
      )
        throw new Problem("integration.hookChanged");
      const release = beforeCommit?.(
        item.source === "user" ? "user" : "project",
      );
      try {
        await f.commit(next, async () => {
          const row = (await inventory(native, path)).entries.find(
            (i) => i.id === a.id,
          );
          if (
            native.state().generation !== generation ||
            !row?.trustMutable ||
            row.trust !== (a.trusted ? "trusted" : "untrusted") ||
            row.enabled !== item.enabled
          )
            throw new Error();
        });
        return { done: true };
      } finally {
        release?.();
      }
    });
  }
  if (!item || item.managed || item.enabled === a.enabled)
    throw new Problem("integration.extensionManaged");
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
    throw new Problem("integration.extensionChanged");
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
