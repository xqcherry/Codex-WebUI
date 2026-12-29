import { publicSchemaKeys } from "./runtime-contract.mts";
import { auth } from "./issues-auth.mts";
import { config } from "./issues-config.mts";
import { connection } from "./issues-connection.mts";
import { filesystem } from "./issues-filesystem.mts";
import { git } from "./issues-git.mts";
import { integration } from "./issues-integration.mts";
import { operation } from "./issues-operation.mts";
import { provider } from "./issues-provider.mts";
import { proxy } from "./issues-proxy.mts";
import { runtime } from "./issues-runtime.mts";
import { thread } from "./issues-thread.mts";
import { turn } from "./issues-turn.mts";

const issues = {
  ...auth,
  ...config,
  ...connection,
  ...filesystem,
  ...git,
  ...integration,
  ...operation,
  ...provider,
  ...proxy,
  ...runtime,
  ...thread,
  ...turn,
} as const;

// A recovery hint is not permission to repeat a request. Only the caller knows
// whether the operation is read-only, already has a receipt, or is CLI-owned.
const classes = {
  invalid: [400, "correct"],
  session: [401, "authenticate"],
  auth: [403, "authenticate"],
  denied: [403, "resolve"],
  missing: [404, "none"],
  conflict: [409, "resolve"],
  busy: [409, "wait"],
  transientConflict: [409, "retryRead"],
  large: [413, "correct"],
  rejected: [422, "none"],
  unsupported: [422, "resolve"],
  limited: [429, "retryRead"],
  partial: [500, "none"],
  internal: [500, "none"],
  protocol: [502, "none"],
  proxy: [502, "proxySettings"],
  uncertain: [502, "reconcile"],
  unavailable: [503, "retryRead"],
  timeout: [504, "retryRead"],
} as const;

export type IssueCode = keyof typeof issues;
type Source<T> = T extends `${infer S}.${string}` ? S : never;
export type IssueSource = Source<IssueCode>;
export type RecoveryKind =
  (typeof classes)[keyof typeof classes][1] | "native" | "reconnect";
export type IssueParams = {
  limit?: number;
  version?: string;
  component?: string;
};
export type AppIssue = {
  code: IssueCode;
  source: IssueSource;
  severity: "info" | "warning" | "error";
  recovery: RecoveryKind;
  params?: IssueParams;
  diagnosticId?: string;
  diagnostic?: DiagnosticDetails;
};

export function isIssueCode(code: unknown): code is IssueCode {
  return typeof code === "string" && Object.hasOwn(issues, code);
}

export function httpStatus(code: IssueCode) {
  return classes[issues[code]][0];
}

export function createIssue(code: IssueCode, params?: IssueParams): AppIssue {
  const recovery = classes[issues[code]][1];
  const issue: AppIssue = {
    code,
    source: code.split(".")[0] as IssueSource,
    severity:
      issues[code] === "partial" ||
      recovery === "wait" ||
      recovery === "reconcile" ||
      code === "turn.interrupted"
        ? "warning"
        : "error",
    recovery,
  };
  if (
    code === "operation.capacity" &&
    typeof params?.limit === "number" &&
    Number.isSafeInteger(params.limit) &&
    params.limit > 0
  )
    issue.params = { limit: params.limit };
  if (issue.source === "runtime") {
    const version =
      typeof params?.version === "string" &&
      /^\d{1,8}\.\d{1,8}\.\d{1,8}$/.test(params.version)
        ? params.version
        : undefined;
    const component =
      code.startsWith("runtime.schema") &&
      typeof params?.component === "string" &&
      publicSchemaKeys.has(params.component)
        ? params.component
        : undefined;
    if (version || component)
      issue.params = {
        ...(version && { version }),
        ...(component && { component }),
      };
  }
  return issue;
}

export function recovering(
  issue: AppIssue,
  recovery: "native" | "reconnect" | "retryRead",
): AppIssue {
  return { ...issue, recovery, severity: "info" };
}

// Rebuild from the allowlist on both sides. Never spread a native envelope,
// cache an unknown error's prose or accept a peer's arbitrary recovery policy.
export function readIssue(value: unknown): AppIssue | undefined {
  if (!value || typeof value !== "object" || !("code" in value)) return;
  const obj = value as Partial<AppIssue>;
  if (!isIssueCode(obj.code)) return createIssue("operation.unrecognized");
  const issue = createIssue(obj.code, obj.params);
  if (
    typeof obj.diagnosticId === "string" &&
    /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(obj.diagnosticId)
  )
    issue.diagnosticId = obj.diagnosticId;
  if (issue.diagnosticId && obj.diagnostic) {
    const { occurredAt, phase, attempts, outcome } = obj.diagnostic;
    if (
      Number.isSafeInteger(occurredAt) &&
      occurredAt > 0 &&
      occurredAt <= 8.64e15 &&
      Number.isSafeInteger(attempts) &&
      attempts >= 0 &&
      attempts <= 999 &&
      phases.includes(phase) &&
      outcomes.includes(outcome)
    )
      issue.diagnostic = { occurredAt, phase, attempts, outcome };
  }
  if (
    obj.severity === "info" &&
    ((obj.recovery === "native" &&
      (issue.source === "provider" ||
        issue.source === "turn" ||
        issue.source === "proxy" ||
        issue.code === "auth.provider" ||
        issue.code === "auth.forbidden")) ||
      ((obj.recovery === "reconnect" || obj.recovery === "retryRead") &&
        issue.recovery === "retryRead"))
  )
    return recovering(issue, obj.recovery);
  if (
    obj.recovery === "reconcile" &&
    (obj.code === "runtime.timeout" || obj.code === "runtime.exited")
  )
    return { ...issue, recovery: "reconcile", severity: "warning" };
  return issue;
}

// A receipt, completed HTTP error or historical turn cannot be "retrying".
// Keep its identity and diagnostic correlation while ending live progress.
export function settledIssue(value: unknown) {
  const issue = readIssue(value);
  if (issue?.severity !== "info") return issue;
  const terminal = createIssue(issue.code, issue.params);
  if (issue.diagnosticId) terminal.diagnosticId = issue.diagnosticId;
  if (issue.diagnostic)
    terminal.diagnostic = { ...issue.diagnostic, outcome: "failed" };
  return terminal;
}

const phases = [
  "request",
  "rpc",
  "turn",
  "history",
  "receipt",
  "stream",
  "render",
  "resource",
] as const;
const outcomes = ["recovering", "recovered", "failed", "unknown"] as const;
type DiagnosticDetails = {
  occurredAt: number;
  phase: (typeof phases)[number];
  attempts: number;
  outcome: (typeof outcomes)[number];
};
export type IssueDiagnostic = Pick<AppIssue, "code" | "source"> &
  DiagnosticDetails & {
    diagnosticId: string;
  };
