import {
  createIssue,
  recovering,
  type AppIssue,
  type IssueCode,
} from "../../packages/protocol/src/issues.mts";
import { diagnosticIssue, legacyMessage, NativeRejection } from "./problem.mts";

const transport = [
  "httpConnectionFailed",
  "responseStreamConnectionFailed",
  "responseStreamDisconnected",
  "responseTooManyFailedAttempts",
] as const;

const nativeKinds: Readonly<Record<string, IssueCode>> = {
  unauthorized: "auth.provider",
  rateLimitExceeded: "provider.rateLimit",
  usageLimitExceeded: "provider.rateLimit",
  serverOverloaded: "provider.overloaded",
  modelNotFound: "provider.modelMissing",
  contextWindowExceeded: "turn.context",
  sandboxError: "turn.sandbox",
};

// Only inspect authoritative error envelopes. The CLI may coarsen failures
// (DNS, tunnel, refused port) to the same status-less disconnect. A configured
// proxy or elapsed time is NOT evidence of a proxy failure.
function transportKind(info: unknown) {
  return transport.find(
    (key) => info && typeof info === "object" && Object.hasOwn(info, key),
  );
}
function structuredIssue(error: any): AppIssue | undefined {
  if (!error || typeof error !== "object") return;
  const info = error.codexErrorInfo;
  if (typeof info === "string" && Object.hasOwn(nativeKinds, info))
    return createIssue(nativeKinds[info]);
  const kind = transportKind(info);
  const status =
    (kind ? info[kind]?.httpStatusCode : undefined) ?? error.httpStatusCode;
  if (Number.isInteger(status)) {
    if (status === 407) return createIssue("proxy.auth");
    if (status === 401) return createIssue("auth.provider");
    if (status === 403) return createIssue("auth.forbidden");
    if (status === 408 || status === 504)
      return createIssue("provider.timeout");
    if (status === 429) return createIssue("provider.rateLimit");
    if (status === 503) return createIssue("provider.overloaded");
    if (status >= 500 && status < 600)
      return createIssue("provider.unavailable");
    if (status >= 400 && status < 500) return createIssue("turn.failed");
  }
}
export function networkIssue(error: any): AppIssue | undefined {
  if (!error || typeof error !== "object") return;
  const issue = structuredIssue(error);
  if (issue) return issue;
  const text = [error.message, error.additionalDetails]
    .filter((m) => typeof m === "string")
    .map((m) => m.slice(0, 4096))
    .join("\n");
  if (
    /proxy authentication (required|failed)|proxy (?:returned|responded with) (?:http )?407\b/i.test(
      text,
    )
  )
    return createIssue("proxy.auth");
  if (
    /proxy (?:connection refused|connect refused)|(?:failed to connect to (?:the )?proxy|proxy connect error)[^\n]*connection refused/i.test(
      text,
    )
  )
    return createIssue("proxy.refused");
  if (
    /error tunneling (?:through|to) (?:the )?proxy|proxy tunnel (?:failed|error)/i.test(
      text,
    )
  )
    return createIssue("proxy.tunnel");
  if (
    /failed to connect to (?:the )?proxy|proxy connect(?:ion)? (?:error|failed)/i.test(
      text,
    )
  )
    return createIssue("proxy.failed");
  if (/timed out|\btimeout\b/i.test(text))
    return createIssue("provider.timeout");
  if (
    /dns error|failed to lookup address|name resolution failed|\bENOTFOUND\b/i.test(
      text,
    )
  )
    return createIssue("provider.dns");
  if (
    transportKind(error.codexErrorInfo) ||
    /stream disconnected|connection reset|connection refused|error sending request/i.test(
      text,
    )
  )
    return createIssue("provider.disconnected");
}

export function rpcRejection(method: string, error: any): NativeRejection {
  const configError =
    method === "config/batchWrite"
      ? error.data?.config_write_error_code
      : undefined;
  const reject = (code: IssueCode) =>
    new NativeRejection(code, error, configError);
  if (configError === "configVersionConflict") return reject("config.changed");
  if (configError === "configValidationError") return reject("config.invalid");
  const network = structuredIssue(error.data) ?? structuredIssue(error);
  if (network) return reject(network.code);
  if (error.code === -32601) return reject("runtime.capability");
  if (error.code === -32602) return reject("operation.invalid");
  if (error.code === -32001) return reject("runtime.overloaded");
  const text =
    typeof error.message === "string" ? error.message.slice(0, 4096) : "";
  // Older CLI versions do not report a structured "not loaded" rejection.
  if (
    method === "thread/read" &&
    /no rollout found|thread not found|^thread not loaded:/i.test(text)
  )
    return reject("thread.missing");
  if (/active writer/i.test(text)) return reject("thread.occupied");
  if (
    error.code === -32603 &&
    /(?:^|: )failed to read model instructions file /i.test(text)
  )
    return reject("runtime.instructions");
  const fallback =
    method === "account/rateLimits/read" ? "auth.quota" : "runtime.rejected";
  return reject(
    networkIssue(error.data)?.code ?? networkIssue(error)?.code ?? fallback,
  );
}

// Keep old fields on the wire for an already-open page during an upgrade.
// Internal state and recovery decisions use AppIssue, never its translation.
export function turnIssue(issue: AppIssue, retry = false) {
  return {
    ...(retry ? recovering(issue, "native") : issue),
    message: legacyMessage(issue),
    proxy: issue.source === "proxy",
    retry,
  };
}
export type NetworkIssue = ReturnType<typeof turnIssue>;
export function publicTurnError(
  error: unknown,
  phase: "history" | "turn" = "history",
  retry = false,
) {
  if (!error) return;
  const issue = networkIssue(error);
  return turnIssue(
    issue ??
      diagnosticIssue(
        createIssue("turn.failed"),
        phase,
        retry ? "recovering" : "failed",
      ),
    retry,
  );
}
