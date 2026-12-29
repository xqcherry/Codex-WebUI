import { createHmac, randomBytes } from "node:crypto";
import { dirname, isAbsolute, join, resolve, sep } from "node:path";
import { z } from "zod";
import type { DiagnosticWarning } from "../../packages/protocol/src/warnings.mts";

const id = z.string().uuid();
const message = z.string().min(1).max(24000);
const optional = message.nullish();
const longPath = z.string().max(8192);
const config = z.object({
  summary: message,
  details: optional,
  path: longPath.nullish(),
  range: z
    .object({
      start: z.object({ line: z.number().int().min(1).max(1_000_000) }),
    })
    .nullish(),
});
const deprecation = z.object({ summary: message, details: optional });
const native = z.object({ message, threadId: id.nullish() });
const guardian = z.object({ message, threadId: id });
const mcp = z.object({
  status: z.literal("failed"),
  name: z.string().max(150),
  threadId: id.nullish(),
  failureReason: z.literal("reauthenticationRequired").nullish(),
});
export const warningRequest = z.strictObject({
  threadId: id.optional(),
  cwd: z.string().max(4096).optional(),
});

// Protocol summaries are prose, not log files. Remove source excerpts,
// credentials and transport addresses before retaining any diagnostic.
export function publicDiagnostic(raw: string) {
  return raw
    .replace(/\p{Cf}/gu, "")
    .replace(/[\x00-\x08\x0b-\x1f\x7f-\x9f]/g, "")
    .split("\n")
    .map((line) =>
      line.length > 1600
        ? "[已隐藏过长的诊断行]"
        : line
            .replace(
              /^.*\b(?:[\w-]*(?:api[_-]?key|authorization|password|secret|token|credential|cookie)[\w-]*)["']?\s*[:=].*$/i,
              "[已隐藏敏感配置行]",
            )
            .replace(/^\s*\d+\s*[|│].*$/, "[已隐藏配置摘录]")
            .replace(/\b(?:Bearer|Basic)\s+[\w.~+/=-]+/gi, "[已隐藏凭据]")
            .replace(
              /\b(?:sk-[\w-]{8,}|gh[pousr]_[\w]{8,}|github_pat_[\w_]{8,}|AKIA[0-9A-Z]{16})\b/g,
              "[已隐藏凭据]",
            )
            .replace(/\b[A-Za-z][\w+.-]*:\/\/[^\s<>'"`]+/g, "[已隐藏地址]")
            .replace(
              /\b(?:localhost|(?:\d{1,3}\.){3}\d{1,3}|(?:[\w-]+\.)+[a-z]{2,}):\d{1,5}\b/gi,
              "[已隐藏地址]",
            )
            .replace(/(["'`])(?:[a-z]:[\\/]|~?\/)[^\n]*?\1/gi, "[已隐藏路径]")
            .replace(
              /(^|[\s(`'"=\[<])(?:[a-z]:[\\/]|~?\/)[^\s`'"<>|)\]]+/gi,
              "$1[已隐藏路径]",
            )
            .replace(
              /\b[A-Za-z0-9.!#$%&'*+\/=?^_`{|}~-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b/g,
              "[已隐藏账号]",
            )
            .replace(/\b[0-9a-f]{32,}\b/gi, "[已隐藏标识]")
            .trimEnd(),
    )
    .join("\n")
    .trim()
    .slice(0, 3200);
}

type Target = { threadId?: string; cwd?: string };
type Internal = DiagnosticWarning & { target: Target };
const commonLimit = 80;
const scopedLimit = 240;
const scopeLimit = 80;

function source(path: string | null | undefined, home: string) {
  if (path == null) return {};
  if (!isAbsolute(path) || resolve(path) !== path) return undefined;
  if (path === join(home, "config.toml") || path === "/etc/codex/config.toml")
    return { file: "config.toml" };
  const base = dirname(path);
  if (path.endsWith(sep + "config.toml") && base.endsWith(sep + ".codex"))
    return { file: ".codex/config.toml", cwd: dirname(base) };
  if (path.endsWith(".rules") && base === join(home, "rules"))
    return { file: "rules/*.rules" };
  if (path.endsWith(".rules") && base.endsWith(sep + ".codex" + sep + "rules"))
    return { file: ".codex/rules/*.rules", cwd: dirname(dirname(base)) };
  return undefined;
}

export function createWarningJournal(home: string) {
  const salt = randomBytes(32);
  const common = new Map<string, Internal>();
  const scoped = new Map<string, Internal>();
  let truncated = false;

  function retain(
    base: Omit<Internal, "id" | "scope" | "lastSeen" | "count" | "generation">,
    generation: number,
    identity: unknown,
  ) {
    const key = createHmac("sha256", salt)
      .update(JSON.stringify([base.kind, base.target, identity]))
      .digest("hex");
    const isScoped = !!(base.target.threadId || base.target.cwd);
    const bucket = isScoped ? scoped : common;
    const previous = bucket.get(key);
    bucket.delete(key);
    bucket.set(key, {
      ...base,
      id: key,
      scope: base.target.threadId
        ? "thread"
        : base.target.cwd
          ? "project"
          : "global",
      lastSeen: Date.now(),
      count: (previous?.count ?? 0) + 1,
      generation,
    });
    if (bucket.size > (isScoped ? scopedLimit : commonLimit)) {
      bucket.delete(bucket.keys().next().value!);
      truncated = true;
    }
  }

  function observe(
    packet: { method?: unknown; params?: unknown },
    generation: number,
  ) {
    if (!packet || typeof packet !== "object") return;
    switch (packet.method) {
      case "configWarning": {
        const data = config.safeParse(packet.params).data;
        if (!data) return;
        const location = source(data.path, home);
        if (!location) return;
        const summary = publicDiagnostic(data.summary);
        if (!summary) return;
        const details = data.details
          ? publicDiagnostic(data.details)
          : undefined;
        retain(
          {
            kind: "config",
            summary,
            details,
            file: location.file,
            line: data.range?.start.line,
            target: { cwd: location.cwd },
          },
          generation,
          data,
        );
        break;
      }
      case "deprecationNotice": {
        const data = deprecation.safeParse(packet.params).data;
        if (!data) return;
        const summary = publicDiagnostic(data.summary);
        if (summary)
          retain(
            {
              kind: "deprecation",
              summary,
              details: data.details
                ? publicDiagnostic(data.details)
                : undefined,
              target: {},
            },
            generation,
            data,
          );
        break;
      }
      case "warning":
      case "guardianWarning": {
        const type = packet.method === "warning" ? native : guardian;
        const data = type.safeParse(packet.params).data;
        if (!data) return;
        const summary = publicDiagnostic(data.message);
        if (!summary) return;
        retain(
          {
            kind: packet.method === "warning" ? "runtime" : "guardian",
            summary,
            target: { threadId: data.threadId ?? undefined },
          },
          generation,
          data,
        );
        break;
      }
      case "mcpServer/startupStatus/updated": {
        const data = mcp.safeParse(packet.params).data;
        if (!data) return;
        const label = publicDiagnostic(data.name);
        retain(
          {
            kind: "mcp",
            summary:
              data.failureReason === "reauthenticationRequired"
                ? "MCP 服务需要重新认证"
                : "MCP 服务启动失败",
            details: label || undefined,
            target: { threadId: data.threadId ?? undefined },
          },
          generation,
          data,
        );
        break;
      }
    }
  }

  function read(target: Target = {}) {
    const applicable = [...scoped.values()].filter((row) =>
      row.target.threadId
        ? row.target.threadId === target.threadId
        : row.target.cwd === target.cwd,
    );
    const rows = [...common.values(), ...applicable.slice(-scopeLimit)]
      .sort((a, b) => b.lastSeen - a.lastSeen)
      .map(({ target: _target, ...row }) => row);
    return { rows, truncated: truncated || applicable.length > scopeLimit };
  }
  return { observe, read };
}

// Use the service's existing diagnostic stream. Explicit fields only: never
// log the Error object, request payload, project path, thread ID or RPC reply.
export function recordDiagnostic({
  diagnosticId,
  code,
  source,
  occurredAt,
  phase,
  attempts,
  outcome,
}: import("../../packages/protocol/src/issues.mts").IssueDiagnostic) {
  console.warn(
    JSON.stringify({
      diagnosticId,
      code,
      source,
      occurredAt,
      phase,
      attempts,
      outcome,
    }),
  );
}
