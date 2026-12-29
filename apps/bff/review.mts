import { createIssue } from "../../packages/protocol/src/issues.mts";
import { networkIssue } from "./network-error.mts";
import { z } from "zod";
import { isAbsolute, resolve } from "node:path";
import { Problem } from "./native.mts";

// A future native policy must not silently become "granular".
const approval = z.union([
  z.enum(["untrusted", "on-request", "never"]),
  z.strictObject({
    granular: z.strictObject({
      mcp_elicitations: z.boolean(),
      request_permissions: z.boolean().optional(),
      rules: z.boolean(),
      sandbox_approval: z.boolean(),
      skill_approval: z.boolean().optional(),
    }),
  }),
]);
export function approvalName(value: unknown) {
  const result = approval.safeParse(value);
  if (!result.success) return null;
  return typeof result.data === "string" ? result.data : "granular";
}

const path = z
  .string()
  .refine((p) => isAbsolute(p) && p === resolve(p) && !/[\x00-\x1f]/.test(p));
const rules = z
  .strictObject({
    network: z.strictObject({ enabled: z.literal(true) }).nullish(),
    fileSystem: z
      .strictObject({
        read: z.array(path).nullish(),
        write: z.array(path).nullish(),
        entries: z
          .array(
            z.strictObject({
              access: z.enum(["read", "write", "deny"]),
              path: z.strictObject({ type: z.literal("path"), path }),
            }),
          )
          .optional(),
        globScanMaxDepth: z.number().int().nonnegative().optional(),
      })
      .nullish(),
  })
  .refine(
    (p) =>
      !!(
        p.network ||
        p.fileSystem?.read?.length ||
        p.fileSystem?.write?.length ||
        p.fileSystem?.entries?.length
      ),
  );

export const kinds = new Map([
  ["item/commandExecution/requestApproval", "command"],
  ["item/fileChange/requestApproval", "file"],
  ["item/tool/requestUserInput", "input"],
  ["item/permissions/requestApproval", "permissions"],
]);
export function reviewable(kind: string, p: any) {
  if (!p.itemId || (p.environmentId && p.environmentId !== "local"))
    return false;
  switch (kind) {
    case "command":
      return (
        (!p.kind ||
          ["command", "humanCommand", "writeStdin"].includes(p.kind)) &&
        !!(p.command || p.networkApprovalContext?.host)
      );
    case "file":
      return (
        !p.grantRoot &&
        !!p.changes?.length &&
        p.changes.every(
          (c: any) =>
            c.path && ["add", "delete", "update"].includes(c.kind?.type),
        )
      );
    case "input":
      return (
        Array.isArray(p.questions) &&
        p.questions.length > 0 &&
        p.questions.every((q: any) => q.id && q.question)
      );
    case "permissions":
      return rules.safeParse(p.permissions).success;
    default:
      return false;
  }
}
// Browser supplies an answer, never a JSON-RPC id, command or permission profile.
export function decision(
  kind: string,
  p: any,
  approve: boolean,
  answers?: Record<string, string>,
) {
  if (approve && !reviewable(kind, p))
    throw new Problem("operation.invalidScope");
  if (kind === "permissions") {
    const permissions: Record<string, unknown> = {};
    if (approve) {
      const requested = rules.parse(p.permissions);
      if (requested.network) permissions.network = requested.network;
      if (requested.fileSystem) permissions.fileSystem = requested.fileSystem;
    }
    return { permissions, scope: "turn" };
  }
  if (kind === "input") {
    if (!approve) return { answers: {} };
    return {
      answers: Object.fromEntries(
        p.questions.map((q: any) => {
          const value = answers?.[q.id];
          if (
            typeof value !== "string" ||
            !value.trim() ||
            (q.options?.length &&
              !q.isOther &&
              !q.options.some((o: any) => o.label === value))
          )
            throw new Problem("operation.answersRequired");
          return [q.id, { answers: [value] }];
        }),
      ),
    };
  }
  return { decision: approve ? "accept" : "decline" };
}

export function publicItem(item: any) {
  // Agent replies and successful tool output are conversation content.
  // Failure envelopes, including native agent error strings, are not.
  if (item.type === "mcpToolCall" && (item.error || item.status === "failed")) {
    const { error, ...detail } = item;
    return {
      ...detail,
      issue: networkIssue(error) ?? createIssue("integration.mcpCall"),
    };
  }
  if (item.type === "collabAgentToolCall" && item.agentsStates) {
    const states = Object.entries<any>(item.agentsStates).map(([id, state]) => {
      if (state?.status !== "errored" && state?.status !== "failed")
        return [id, state];
      const issue = networkIssue(state) ?? createIssue("turn.subagentFailed");
      return [id, { status: state.status, issue }];
    });
    return { ...item, agentsStates: Object.fromEntries(states) };
  }
  if (item.type === "reasoning")
    return {
      id: item.id,
      type: item.type,
      summary: Array.isArray(item.summary)
        ? item.summary.map((part: unknown) =>
            typeof part === "string" ? part : "",
          )
        : [],
    };
  return item;
}
