import type { FastifyReply, FastifyRequest } from "fastify";
import { randomUUID } from "node:crypto";
import { z } from "zod";
import {
  createIssue,
  httpStatus,
  type AppIssue,
  type IssueCode,
  type IssueDiagnostic,
  type IssueParams,
} from "../../packages/protocol/src/issues.mts";
import { zh } from "../../packages/protocol/src/issue-text-zh.mts";
import { issueText } from "../../packages/protocol/src/issue-text.mts";
import { recordDiagnostic } from "./warnings.mts";

// Only compatibility fields use the old locale. Never serialize Error, cause,
// or a native diagnostic (which may contain the prompt or a proxy password).
export const legacyMessage = (issue: AppIssue) => issueText(issue, zh);

export class Problem extends Error {
  readonly issue: AppIssue;
  constructor(
    code: IssueCode,
    options: ErrorOptions & { params?: IssueParams; detail?: string } = {},
  ) {
    const issue = createIssue(code, options.params);
    super(
      legacyMessage(issue) + (options.detail ? " · " + options.detail : ""),
      options,
    );
    this.issue = issue;
  }
}

export class NativeRejection extends Problem {
  readonly configError?: "configVersionConflict" | "configValidationError";
  constructor(code: IssueCode, cause?: unknown, configError?: unknown) {
    super(code, { cause });
    if (
      configError === "configVersionConflict" ||
      configError === "configValidationError"
    )
      this.configError = configError;
  }
}

// An interrupted native RPC is not a rejection. The read policy may retry a
// read, but callers waiting for a write must instead reconcile the original.
export class NativeTimeout extends Problem {
  constructor(
    code: "runtime.timeout" | "runtime.exited" = "runtime.timeout",
    cause?: unknown,
  ) {
    super(code, { cause });
  }
}

const reported = new WeakMap<object, AppIssue>();
export function diagnosticIssue(
  issue: AppIssue,
  phase: IssueDiagnostic["phase"],
  outcome: IssueDiagnostic["outcome"] = "failed",
  attempts = 0,
): AppIssue {
  if (issue.diagnosticId) return issue;
  const diagnosticId = randomUUID();
  const diagnostic = { occurredAt: Date.now(), phase, attempts, outcome };
  recordDiagnostic({
    diagnosticId,
    code: issue.code,
    source: issue.source,
    ...diagnostic,
  });
  return { ...issue, diagnosticId, diagnostic };
}

function classify(error: unknown): AppIssue {
  if (error instanceof Problem) return error.issue;
  if (error instanceof z.ZodError) return createIssue("operation.invalid");
  switch ((error as NodeJS.ErrnoException | null)?.code) {
    case "FST_ERR_CTP_INVALID_JSON_BODY":
    case "FST_ERR_CTP_EMPTY_JSON_BODY":
    case "FST_ERR_CTP_INVALID_MEDIA_TYPE":
      return createIssue("operation.invalid");
    case "FST_ERR_CTP_BODY_TOO_LARGE":
      return createIssue("operation.large");
    case "ENOENT":
    case "ENOTDIR":
      return createIssue("filesystem.missing");
    case "EACCES":
    case "EPERM":
    case "EROFS":
      return createIssue("filesystem.denied");
    case "EEXIST":
      return createIssue("filesystem.exists");
    case "ENOSPC":
      return createIssue("filesystem.storageFull");
    default:
      return createIssue("operation.internal");
  }
}

export function publicIssue(
  error: unknown,
  phase: IssueDiagnostic["phase"] = "request",
): AppIssue {
  const key = typeof error === "object" && error !== null ? error : undefined;
  const previous = key && reported.get(key);
  if (previous) return previous;
  const issue = classify(error);
  if (httpStatus(issue.code) < 500 && issue.code !== "runtime.rejected")
    return issue;
  const result = diagnosticIssue(
    issue,
    phase,
    issue.recovery === "reconcile" || error instanceof NativeTimeout
      ? "unknown"
      : "failed",
  );
  if (key) reported.set(key, result);
  return result;
}

export function errorBody(issue: AppIssue) {
  return { issue, error: legacyMessage(issue) };
}

export function actionFailure(error: unknown) {
  let issue = publicIssue(error, "receipt");
  if (error instanceof NativeTimeout)
    issue = { ...issue, severity: "warning", recovery: "reconcile" };
  return { issue, failure: legacyMessage(issue) };
}

export function handleProblem(
  error: unknown,
  _request: FastifyRequest,
  reply: FastifyReply,
) {
  const issue = publicIssue(error);
  return reply.code(httpStatus(issue.code)).send(errorBody(issue));
}
