import {
  Bot,
  ChevronRight,
  CircleCheck,
  FileDiff,
  FileText,
  Search,
  Terminal,
  Wrench,
  Brain,
  ListChecks,
} from "lucide-react";
import { actionKind } from "./tool-groups";
import { Diff } from "./code";

const status: Record<string, string> = {
  inProgress: "执行中",
  running: "运行中",
  started: "已启动",
  completed: "已完成",
  interacted: "已交互",
  pending: "等待中",
  pendingInit: "正在初始化",
  declined: "已拒绝",
  interrupted: "已中断",
  failed: "失败",
  errored: "发生错误",
  shutdown: "已关闭",
  notFound: "未找到",
  cancelled: "已取消",
};
function state(value: string) {
  return typeof value === "string"
    ? Object.hasOwn(status, value)
      ? status[value]
      : value
    : "";
}
const operations: Record<string, string> = {
  add: "新增",
  delete: "删除",
  update: "修改",
};
export function Change({ change: c }: { change: any }) {
  const kind = c.kind?.type;
  const prefix = kind === "add" ? "+" : kind === "delete" ? "-" : "";
  const raw = String(c.diff ?? "");
  const text =
    prefix && raw
      ? raw
          .replace(/\n$/, "")
          .split("\n")
          .map((line) => prefix + line)
          .join("\n")
      : raw;
  return (
    <section className="change">
      <strong>
        {operations[kind] || kind} · {c.path}
        {c.kind?.move_path ? " → " + c.kind.move_path : ""}
      </strong>
      {text ? <Diff text={text} /> : <small>无文本差异</small>}
    </section>
  );
}
export function Activity({
  item: i,
  pending = false,
}: {
  item: any;
  pending?: boolean;
}) {
  if (i.type === "activityGroup")
    return (
      <details
        className="activity grouped"
        data-kind={actionKind(i.children[0])}
      >
        <summary>
          <CircleCheck />
          <span>
            {i.title} · {i.children.length} 次
          </span>
          <small>已完成</small>
          <ChevronRight />
        </summary>
        {i.children.map((child: any) => (
          <Activity key={child.id} item={child} />
        ))}
      </details>
    );
  const kind = actionKind(i);
  const file = i.type === "fileChange",
    agent = i.type === "collabAgentToolCall",
    sub = i.type === "subAgentActivity",
    reason = i.type === "reasoning";
  if (reason && !i.summary?.some(Boolean)) return null;
  const states = Object.values(i.agentsStates ?? {}) as {
    status: string;
    message?: string;
  }[];
  const broken =
    ["failed", "errored", "declined"].includes(i.status) ||
    (typeof i.exitCode === "number" && i.exitCode !== 0) ||
    states.some((s) => s.status === "errored" || s.status === "notFound");
  const action = i.commandActions?.[0];
  const subject =
    kind === "read"
      ? action?.name || action?.path
      : kind === "search"
        ? action?.query
        : undefined;
  const title = subject
    ? (kind === "read" ? "读取 · " : "搜索 · ") + subject
    : file
      ? "文件变更 · " + i.changes.length + " 项"
      : agent
        ? "子代理 · " + i.tool
        : sub
          ? "子代理 · " + i.agentPath
          : reason
            ? "思考摘要"
            : i.type === "mcpToolCall"
              ? i.server + " / " + i.tool
              : i.type === "webSearch"
                ? "搜索 · " + i.query
                : i.type === "contextCompaction"
                  ? "已压缩上下文"
                  : i.command || i.tool || i.type;
  const Icon =
    kind === "read"
      ? FileText
      : kind === "search"
        ? Search
        : file
          ? FileDiff
          : agent || sub
            ? Bot
            : reason
              ? Brain
              : i.command
                ? Terminal
                : Wrench;
  const output = i.aggregatedOutput ?? JSON.stringify(i, null, 2);
  return (
    <details
      className={"activity" + (broken ? " broken" : "")}
      data-kind={kind}
      data-state={broken ? "failed" : i.status}
      open={pending}
    >
      <summary>
        <Icon />
        <span>{title}</span>
        <small>
          {states.length > 0 &&
            states.filter((s) => s.status === "completed").length +
              "/" +
              states.length +
              " · "}
          {pending ? "待审批" : broken ? "失败" : state(i.status ?? i.kind)}
          {i.durationMs != null &&
            " · " + (i.durationMs / 1000).toFixed(1) + "s"}
        </small>
        <ChevronRight />
      </summary>
      {file ? (
        i.changes.map((c: any, n: number) => <Change key={n} change={c} />)
      ) : reason ? (
        <div className="public-summary">
          {i.summary.map(
            (part: string, index: number) => part && <p key={index}>{part}</p>,
          )}
        </div>
      ) : agent || sub ? (
        <div className="agents">
          {i.model && (
            <small>
              {i.model} · {i.reasoningEffort}
            </small>
          )}
          {states.map((s, n) => (
            <p key={n}>
              <b>
                代理 {n + 1} · {state(s.status)}
              </b>
              {s.message && "\n" + s.message}
            </p>
          ))}
          <details>
            <summary>原始工具输出</summary>
            <pre>{output}</pre>
          </details>
        </div>
      ) : (
        <>
          {i.command && (
            <>
              <pre>{i.command}</pre>
              <small>
                {i.cwd}
                {i.exitCode != null && " · 退出码 " + i.exitCode}
              </small>
            </>
          )}
          {output && <pre>{output}</pre>}
        </>
      )}
    </details>
  );
}
export function Plan({
  steps,
  explanation,
}: {
  steps: { step: string; status: string }[];
  explanation?: string;
}) {
  if (!steps?.length) return null;
  const done = steps.filter((p) => p.status === "completed").length;
  return (
    <details className="steps" open={steps.length < 5 && done < steps.length}>
      <summary>
        <ListChecks />
        执行计划 · {done}/{steps.length}
        <ChevronRight />
      </summary>
      {explanation && <p>{explanation}</p>}
      {steps.map((p, n) => (
        <div key={n}>
          {p.status === "completed" ? <CircleCheck /> : <span>{n + 1}</span>}
          <span>{p.step}</span>
          <small>{state(p.status)}</small>
        </div>
      ))}
    </details>
  );
}
export function Usage({ usage: u }: any) {
  const used = u?.last?.totalTokens;
  if (!Number.isFinite(used) || used < 0) return null;
  const limit = u.modelContextWindow;
  const percent =
    Number.isFinite(limit) && limit > 0
      ? Math.round((used * 100) / limit)
      : undefined;
  return (
    <details className="usage">
      <summary aria-label="查看上下文用量">
        {percent !== undefined && (
          <>
            <progress aria-label="上下文占用" value={used} max={limit} />
            {percent}%
          </>
        )}
        {percent === undefined ? used.toLocaleString() + " tokens" : " 上下文"}
      </summary>
      <div>
        <b>
          {used.toLocaleString()}
          {percent !== undefined ? " / " + limit.toLocaleString() : ""} tokens
        </b>
        {Number.isFinite(u.last.inputTokens) && (
          <small>本次输入 {u.last.inputTokens.toLocaleString()}</small>
        )}
        {Number.isFinite(u.last.outputTokens) && (
          <small>本次输出 {u.last.outputTokens.toLocaleString()}</small>
        )}
        {Number.isFinite(u.total?.totalTokens) && (
          <small>累计 {u.total.totalTokens.toLocaleString()} tokens</small>
        )}
      </div>
    </details>
  );
}
