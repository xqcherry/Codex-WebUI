import { actionKind } from "./tool-groups.ts";
import {
  createIssue,
  readIssue,
  settledIssue,
  type AppIssue,
} from "./issue.ts";

export type ActiveRun = {
  startedAtMs?: number;
  lastActivityAtMs?: number;
  mode?: string;
  reviewing?: boolean;
  compacting?: boolean;
  items: Parameters<typeof actionKind>[0][];
  issue?: AppIssue;
};
export type ExecutionInput = {
  run?: ActiveRun;
  ended?: AppIssue;
  connected: boolean;
  request?: string;
  submission?: "sending" | "accepted" | "checking";
};

// A subscription remains allocated until turn/completed, even after a
// non-retryable error. Do not mistake that bookkeeping for active work.
export const runLabels = {
  working: "执行中",
  failed: "执行失败",
  retrying: "正在重试",
} as const;
export function runPhase(run: { issue?: AppIssue }) {
  return !run.issue
    ? "working"
    : run.issue.recovery === "native"
      ? "retrying"
      : "failed";
}

export const labels = {
  compact: "正在压缩上下文",
  review: "正在审查代码",
  read: "正在读取文件",
  search: "正在搜索",
  command: "正在运行命令",
  change: "正在修改文件",
  mcp: "正在调用工具",
  plan: "正在规划",
  processing: "正在处理",
  input: "等待你的回答",
  approval: "等待你的确认",
  sending: "正在发送",
  checking: "正在核对提交结果…",
} as const;

function activity(run: ActiveRun): keyof typeof labels {
  if (run.compacting) return "compact";
  if (run.reviewing) return "review";
  const item = run.items.findLast((i) => i.status === "inProgress");
  if (item) {
    const kind = actionKind(item);
    if (
      kind === "read" ||
      kind === "search" ||
      kind === "command" ||
      kind === "change" ||
      kind === "mcp"
    )
      return kind;
  }
  return run.mode === "plan" ? "plan" : "processing";
}

// Resolve the live row once, before rendering or animating it. Service loss is
// displayed by the workspace, not as a second, competing error on each run.
export function executionState({
  run,
  ended,
  connected,
  request,
  submission,
}: ExecutionInput) {
  const issue = run ? readIssue(run.issue) : settledIssue(ended);
  if (issue && issue.recovery !== "native")
    return { kind: "failed", issue } as const;
  if (!connected) return { kind: "offline" } as const;
  if (submission === "checking")
    return { kind: "active", activity: "checking" } as const;
  if (issue) return { kind: "retrying", issue } as const;
  if (request)
    return {
      kind: "active",
      activity: request === "input" ? "input" : "approval",
    } as const;
  if (run) return { kind: "active", activity: activity(run) } as const;
  if (submission)
    return {
      kind: "active",
      activity: submission === "sending" ? "sending" : "processing",
    } as const;
  return { kind: "idle" } as const;
}

// Ordinary metadata and delayed output are not evidence of recovery. The
// service sends an explicit null only when the same turn has no active issue.
export function liveIssue(previous: unknown, next: unknown) {
  const current = readIssue(previous);
  if (current && current.recovery !== "native") return current;
  return next === null ? undefined : (readIssue(next) ?? current);
}

export function historyIssue(turn: { status: string; error?: unknown }) {
  const issue = settledIssue(turn.error);
  if (issue) return issue;
  if (turn.status === "failed") return createIssue("turn.failed");
  if (turn.status === "interrupted") return createIssue("turn.interrupted");
}
