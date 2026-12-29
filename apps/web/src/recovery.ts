import { recovering } from "../../../packages/protocol/src/issues.mts";
import { AppError, createIssue, diagnose, type AppIssue } from "./issue.ts";

// All endpoints are POST. A new endpoint or operation is never replayed by
// default. Streams, cursor snapshots, terminal I/O and native turns own their
// own recovery. "read" on automations marks a record as seen, so exclude it.
const queries = new Set([
  "account",
  "agent-tasks",
  "approved-plan",
  "files",
  "files/download",
  "files/preview",
  "files/search",
  "git",
  "git/branches",
  "git/compare",
  "git/history",
  "git/preview",
  "git/remotes",
  "git/workflow",
  "goal",
  "history",
  "integrations",
  "limits",
  "list",
  "locate",
  "mcp-inventory",
  "model-defaults",
  "models",
  "permission-preset",
  "permission-profiles",
  "project-directories",
  "projects",
  "thread-pins",
  "queue",
  "receipt",
  "session-status",
  "status",
  "subagents",
  "title-branch",
  "warnings",
  "worktrees",
]);
const reads: Record<string, readonly string[]> = {
  automations: ["list"],
  "background-terminals": ["list"],
  defaults: ["read"],
  environment: ["read"],
  "experimental-features": ["read"],
  extensions: ["read", "detail"],
  "init-guide": ["read", "preview"],
  instructions: ["read"],
  login: ["status"],
  "marketplace-sources": ["read"],
  mcp: ["read"],
  memories: ["read"],
  "memory-import": ["scan", "preview"],
  network: ["read"],
  "plugin-catalog": ["list", "inspect"],
  "plugin-import": ["scan", "preview"],
  presets: ["read"],
  "preview-roots": ["list"],
  "project-import": ["scan", "preview"],
  "reasoning-summary": ["read"],
  "session-import": ["scan", "preview"],
  "session-picker": ["read"],
  side: ["listSaved", "read"],
  skills: ["list"],
  "status-line": ["read"],
  "syntax-theme": ["read", "preview"],
  "thread-delete": ["preview"],
  "user-settings-import": ["scan", "preview"],
  "window-title": ["read"],
};

export function isReadOnly(path: string, body: unknown) {
  if (queries.has(path)) return true;
  if (!body || typeof body !== "object" || Array.isArray(body)) return false;
  if (path === "preferences" || path === "cli-version")
    return Object.keys(body).length === 0;
  return (
    Object.hasOwn(reads, path) &&
    "op" in body &&
    typeof body.op === "string" &&
    reads[path].includes(body.op)
  );
}

export function retryAfter(header: string | null, now = Date.now()) {
  const value = header?.trim();
  if (!value) return;
  if (/^\d+$/.test(value)) {
    const delay = Number(value) * 1000;
    return Number.isSafeInteger(delay) ? delay : undefined;
  }
  if (!/^(?:Mon|Tue|Wed|Thu|Fri|Sat|Sun)\w*,?\s/i.test(value)) return;
  const date = Date.parse(value);
  if (Number.isFinite(date) && date >= now) return date - now;
}

export const RecoveryPolicy = {
  isReadOnly,
  nextDelay(error: AppError, failures: number, random = Math.random()) {
    if (failures >= 3 || error.issue.recovery !== "retryRead") return;
    return (
      error.retryAfter ??
      Math.round(1000 * 2 ** failures * (0.9 + random * 0.2))
    );
  },
};

export type RecoveryObserver = (issue?: AppIssue) => void;

function wait(ms: number | "online", signal?: AbortSignal) {
  return new Promise<void>((resolve, reject) => {
    signal?.throwIfAborted();
    let timer: ReturnType<typeof setTimeout> | undefined;
    function finish() {
      clearTimeout(timer);
      if (ms === "online") window.removeEventListener("online", finish);
      signal?.removeEventListener("abort", finish);
      if (signal?.aborted) reject(signal.reason);
      else resolve();
    }
    if (ms === "online") window.addEventListener("online", finish);
    else timer = setTimeout(finish, ms);
    signal?.addEventListener("abort", finish, { once: true });
  });
}

export async function recoverRead<T>(
  load: () => Promise<T>,
  signal?: AbortSignal,
  observe?: RecoveryObserver,
): Promise<T> {
  let failures = 0;
  let last: AppIssue | undefined;
  for (;;) {
    signal?.throwIfAborted();
    while (typeof navigator !== "undefined" && navigator.onLine === false) {
      observe?.(recovering(createIssue("connection.offline"), "reconnect"));
      await wait("online", signal);
      signal?.throwIfAborted();
    }
    try {
      const value = await load();
      signal?.throwIfAborted();
      if (last) diagnose(last, "resource", failures, "recovered");
      observe?.();
      return value;
    } catch (error) {
      signal?.throwIfAborted();
      if (!(error instanceof AppError)) throw error;
      let delay = RecoveryPolicy.nextDelay(error, failures);
      if (delay === undefined) {
        if (!failures) throw error;
        const issue = diagnose(error.issue, "resource", failures);
        throw new AppError(issue, { status: error.status, cause: error });
      }
      failures++;
      last = error.issue;
      observe?.(recovering(last, "retryRead"));
      // setTimeout wraps delays larger than a signed 32-bit millisecond count.
      do {
        await wait(Math.min(delay, 0x7fffffff), signal);
        delay -= 0x7fffffff;
      } while (delay > 0);
    }
  }
}
