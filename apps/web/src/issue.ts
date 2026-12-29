import {
  createIssue,
  readIssue,
  settledIssue,
  type AppIssue,
  type IssueCode,
  type IssueDiagnostic,
} from "../../../packages/protocol/src/issues.mts";
import { issueText } from "../../../packages/protocol/src/issue-text.mts";
import { en } from "../../../packages/protocol/src/issue-text-en.mts";
import { zh } from "../../../packages/protocol/src/issue-text-zh.mts";

export { createIssue, readIssue, settledIssue, type AppIssue, type IssueCode };
export const describeIssue = (issue: AppIssue, locale: "en" | "zh-CN") =>
  issueText(issue, locale === "en" ? en : zh);

export class AppError extends Error {
  readonly issue: AppIssue;
  readonly retryAfter?: number;
  readonly status?: number;
  constructor(
    issue: AppIssue | IssueCode,
    options: { status?: number; retryAfter?: number; cause?: unknown } = {},
  ) {
    let problem = typeof issue === "string" ? createIssue(issue) : issue;
    if (
      !problem.diagnosticId &&
      [
        "operation.unknown",
        "operation.unrecognized",
        "operation.internal",
        "connection.invalidResponse",
      ].includes(problem.code)
    )
      problem = diagnose(
        problem,
        "request",
        0,
        problem.recovery === "reconcile" ? "unknown" : "failed",
      );
    super(describeIssue(problem, "zh-CN"), options);
    this.name = "AppError";
    this.issue = problem;
    this.status = options.status;
    this.retryAfter = options.retryAfter;
  }
}

export function isCancelled(error: unknown) {
  return error instanceof DOMException && error.name === "AbortError";
}

export function diagnose(
  problem: AppIssue,
  phase: IssueDiagnostic["phase"],
  attempts = 0,
  outcome: IssueDiagnostic["outcome"] = "failed",
): AppIssue {
  const diagnosticId = problem.diagnosticId ?? crypto.randomUUID();
  const { code, source } = problem;
  const diagnostic = { phase, attempts, outcome, occurredAt: Date.now() };
  // The diagnostic never includes exception prose, caller data or stack frames.
  console.warn(JSON.stringify({ diagnosticId, source, code, ...diagnostic }));
  return { ...problem, diagnosticId, diagnostic };
}

export function diagnosticText(problem: AppIssue) {
  const safe = readIssue(problem);
  if (!safe?.diagnosticId) return "";
  const { diagnosticId, source, code, diagnostic } = safe;
  return JSON.stringify({ diagnosticId, source, code, ...diagnostic }, null, 2);
}

export function normalizeIssue(value: unknown): AppIssue | undefined {
  if (isCancelled(value)) return;
  if (value instanceof AppError) return value.issue;
  if (value instanceof DOMException && value.name === "TimeoutError")
    return createIssue("connection.timeout");
  const issue = readIssue(
    (value as { issue?: unknown } | null)?.issue ?? value,
  );
  return issue ?? diagnose(createIssue("operation.internal"), "resource");
}

export function httpIssue(status: number, body: unknown): AppIssue {
  const typed = settledIssue((body as { issue?: unknown } | null)?.issue);
  if (typed) return typed;
  // Old service or an intermediary: never render a raw response or parse its
  // localized error field to decide whether an operation is safe to repeat.
  switch (status) {
    case 400:
    case 422:
      return createIssue("operation.invalid");
    case 401:
      return createIssue("auth.access");
    case 403:
      return createIssue("operation.denied");
    case 404:
      return createIssue("operation.missing");
    case 408:
    case 504:
      return createIssue("connection.timeout");
    case 409:
      return createIssue("operation.conflict");
    case 413:
      return createIssue("operation.large");
    case 429:
      return createIssue("connection.limited");
    case 500:
    case 502:
    case 503:
      return createIssue("connection.unavailable");
    default:
      return createIssue("operation.unrecognized");
  }
}

export type ActionResult = {
  failure?: string;
  issue?: AppIssue;
  rejected?: boolean;
  retry?: string;
};
export function actionError(out: ActionResult) {
  return new AppError(
    settledIssue(out.issue) ??
      createIssue(
        out.rejected || out.retry
          ? "runtime.rejected"
          : "operation.submissionUnknown",
      ),
  );
}

// Compatibility with old receipts: a nonempty warnings list means partial
// success. Its contents are not a source of translated or trusted text.
export function planWarning(out: { warning?: unknown; warnings?: unknown }) {
  return (
    settledIssue(out.warning) ??
    (Array.isArray(out.warnings) && out.warnings.length
      ? createIssue("thread.planMetadataFailed")
      : undefined)
  );
}
