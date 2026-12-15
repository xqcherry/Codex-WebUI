import { z } from "zod";
import { isDeepStrictEqual } from "node:util";
import { dirname } from "node:path";
import { configFile, documentOf, exclusiveConfig } from "./config-file.mts";
import { Problem, type connectNative } from "./native.mts";
import { hash, secret } from "./runtime.mts";

const name = z
  .string()
  .regex(/^[A-Za-z0-9_-]{1,80}$/)
  .refine((v) => !["__proto__", "constructor", "prototype"].includes(v));
const token = z.string().length(64);
const versionSalt = secret();
const versioned = { name, version: token },
  edit = {
    ...versioned,
    expected: token.optional(),
    cwd: z.string().min(1).optional(),
  };
export const mcpRequest = z.discriminatedUnion("op", [
  z.strictObject({ op: z.literal("read"), cwd: edit.cwd }),
  z.strictObject({ op: z.literal("check"), ...versioned }),
  z.strictObject({ op: z.literal("add"), ...edit, url: z.string().max(2048) }),
  z.strictObject({ op: z.literal("toggle"), ...edit, enabled: z.boolean() }),
]);
type Request = z.infer<typeof mcpRequest>;
type Server = { url?: string; command?: string; enabled?: boolean };
const canToggle = (server: Server | undefined, cwd?: string) =>
  !!server && (!!server.url || (!!cwd && !!server.command && !server.url));
function stableConfig(value: unknown) {
  // Native maps can be serialized in a different order on each config/read.
  return JSON.stringify(value, (_key, member) =>
    member && typeof member === "object" && !Array.isArray(member)
      ? Object.fromEntries(
          Object.keys(member)
            .sort()
            .map((key) => [key, member[key]]),
        )
      : member,
  );
}
function endpoint(url: string) {
  const u = URL.parse(url);
  if (
    !u ||
    u.username ||
    u.password ||
    u.search ||
    u.hash ||
    url.includes("?") ||
    url.includes("#") ||
    !["https:", "http:"].includes(u.protocol) ||
    (u.protocol === "http:" &&
      !["localhost", "127.0.0.1", "[::1]"].includes(u.hostname))
  )
    throw new Problem("请输入 HTTPS 或本机 HTTP 地址，不含凭据、查询或片段");
  return u.href;
}
function update(text: string, a: Extract<Request, { op: "add" | "toggle" }>) {
  const doc = documentOf(text);
  const tables = (doc.mcp_servers ??= {}) as Record<string, Server>;
  const eol = text.includes("\r\n") ? "\r\n" : "\n";
  if (a.op === "add") {
    if (Object.hasOwn(tables, a.name)) throw new Problem("服务名称已存在");
    const url = endpoint(a.url);
    tables[a.name] = { url, enabled: false };
    text += [
      eol + "[mcp_servers." + a.name + "]",
      "url = " + JSON.stringify(url),
      "enabled = false",
      "",
    ].join(eol);
  } else {
    if (!Object.hasOwn(tables, a.name))
      throw new Problem("请选择服务所属配置层");
    const table = tables[a.name];
    if (a.enabled === (table.enabled !== false))
      throw new Problem("服务状态已变化");
    const header = new RegExp(
      "^[ \\t]*\\[mcp_servers\\.(?:" +
        a.name +
        '|"' +
        a.name +
        "\"|'" +
        a.name +
        "')\\][ \\t]*(?:#[^\\r\\n]*)?\\r?$",
      "m",
    );
    const hit = header.exec(text);
    if (!hit) throw new Problem("服务使用复杂配置格式，已保留原件");
    const offset = hit.index + hit[0].length;
    const tail = text.slice(offset);
    const rest =
      table.enabled == null
        ? (hit[0].endsWith("\r") ? "\n" : eol) + "enabled = " + a.enabled + tail
        : tail.replace(
            /^([ \t]*enabled[ \t]*=[ \t]*)(?:true|false)([ \t]*(?:#[^\r\n]*)?\r?)$/m,
            (_, start, end) => start + a.enabled + end,
          );
    text = text.slice(0, offset) + rest;
    table.enabled = a.enabled;
  }
  if (
    Buffer.byteLength(text) > 1048576 ||
    !isDeepStrictEqual(structuredClone(doc), structuredClone(documentOf(text)))
  )
    throw new Problem("服务配置无法无损更新，已保留原件");
  return text;
}
export async function mcp(
  native: Awaited<ReturnType<typeof connectNative>>,
  a: Request,
) {
  const cwd = a.op === "check" ? undefined : a.cwd;
  const file = await configFile(cwd);
  const load = async () => {
    const { config, layers } = await native.call("config/read", {
      cwd,
      includeLayers: true,
    });
    const servers: Record<string, Server> = config.mcp_servers ?? {};
    const layer = layers?.find(
      (l: { name: { type: string; dotCodexFolder: string } }) =>
        l.name.type === "project" &&
        l.name.dotCodexFolder === dirname(file.path),
    );
    return { servers, disabled: !!layer?.disabledReason, project: !!layer };
  };
  const { servers, disabled } = await load();
  const version = hash(
    stableConfig([
      versionSalt,
      file.version,
      servers,
      disabled,
      native.state().generation,
    ]),
  );
  const own = (documentOf(file.original).mcp_servers ?? {}) as Record<
    string,
    Server
  >;
  if (a.op === "read")
    return {
      version,
      path: file.path,
      disabled,
      items: Object.entries(servers).map(([id, c]) => ({
        name: id,
        enabled: c.enabled !== false,
        origin: c.url ? URL.parse(c.url)?.origin : "本地进程",
        local: Object.hasOwn(own, id),
        mutable:
          name.safeParse(id).success &&
          Object.hasOwn(own, id) &&
          !disabled &&
          canToggle(c, cwd),
        checkable:
          !cwd && !!c.url && name.safeParse(id).success && c.enabled !== false,
      })),
    };
  if (version !== a.version) throw new Problem("服务配置已变化，请刷新后重试");
  const server = Object.hasOwn(servers, a.name) ? servers[a.name] : undefined;
  if (a.op === "check") {
    if (!server?.url || server.enabled === false)
      throw new Problem("请先启用此 HTTP 服务");
    const { data } = await native.call(
      "mcpServerStatus/list",
      { serverName: a.name, detail: "toolsAndAuthOnly" },
      20000,
    );
    const row = data.find((v: { name: string }) => v.name === a.name);
    if (!row || row.toolsError || row.runtimeStatus === "failed")
      throw new Problem("服务不可用，请检查地址、授权和服务进程");
    if (
      row.authStatus === "notLoggedIn" ||
      row.runtimeStatus === "authenticationRequired"
    )
      throw new Problem("服务需要认证，请检查本机授权");
    if (
      !row.serverInfo &&
      row.runtimeStatus !== "connected" &&
      !Object.keys(row.tools ?? {}).length
    )
      throw new Problem("尚未确认服务连接，请检查地址和服务进程");
    const names = Object.keys(row.tools ?? {}).sort();
    return { tools: names.length, names };
  }
  if (disabled) throw new Problem("CLI 未启用此项目配置");
  if (a.op === "add" && server) throw new Problem("已有同名服务");
  if (a.op === "toggle" && !canToggle(server, cwd))
    throw new Problem("请选择当前配置层中的服务");
  const next = update(file.original ?? "", a);
  const expected = hash(JSON.stringify([version, next]));
  const enabled = a.op === "toggle" && a.enabled;
  if (!a.expected)
    return {
      expected,
      name: a.name,
      enabled,
      origin:
        a.op === "add"
          ? endpoint(a.url)
          : server?.url
            ? URL.parse(server.url)?.origin
            : "本地进程",
    };
  if (expected !== a.expected) throw new Problem("预览已变化，请重新核对");
  return exclusiveConfig(async () => {
    await file.commit(next, async () => {
      const state = await load();
      const row = state.servers[a.name];
      if (
        state.disabled ||
        (cwd && !state.project) ||
        !row ||
        (row.enabled !== false) !== enabled ||
        (a.op === "add" && row.url !== endpoint(a.url)) ||
        (a.op === "toggle" && row.command !== server?.command)
      )
        throw new Error();
    });
    return { done: true };
  });
}
