import { IssueView } from "./issue-view";
import { readIssue, type AppIssue } from "./issue";
import { createPortal } from "react-dom";
import { useId, useLayoutEffect, useRef, useState } from "react";
import { anchorPopover } from "./popover";
import { useLocale } from "./i18n";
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
  const { t: tr } = useLocale();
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
        {tr(operations[kind] || kind)} · {c.path}
        {c.kind?.move_path ? " → " + c.kind.move_path : ""}
      </strong>
      {text ? <Diff text={text} /> : <small>{tr("无文本差异")}</small>}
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
  const { t: tr } = useLocale();
  if (i.type === "activityGroup")
    return (
      <details
        className="activity grouped"
        data-kind={actionKind(i.children[0])}
      >
        <summary>
          <CircleCheck />
          <span>
            {tr(i.title)} · {i.children.length} {tr("次")}
          </span>
          <small>{tr("已完成")}</small>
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
    issue?: AppIssue;
  }[];
  const broken =
    !!i.issue ||
    ["failed", "errored", "declined"].includes(i.status) ||
    (typeof i.exitCode === "number" && i.exitCode !== 0) ||
    states.some((s) => ["errored", "failed", "notFound"].includes(s.status));
  const action = i.commandActions?.[0];
  const subject =
    kind === "read"
      ? action?.name || action?.path
      : kind === "search"
        ? action?.query
        : undefined;
  const title = subject
    ? (kind === "read" ? tr("读取 · ") : tr("搜索 · ")) + subject
    : file
      ? tr("文件变更 · ") + i.changes.length + tr(" 项")
      : agent
        ? tr("子代理 · ") + i.tool
        : sub
          ? tr("子代理 · ") + i.agentPath
          : reason
            ? tr("思考摘要")
            : i.type === "mcpToolCall"
              ? i.server + " / " + i.tool
              : i.type === "webSearch"
                ? tr("搜索 · ") + i.query
                : i.type === "contextCompaction"
                  ? tr("已压缩上下文")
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
          {pending
            ? tr("待审批")
            : broken
              ? tr("失败")
              : tr(state(i.status ?? i.kind))}
          {i.durationMs != null &&
            " · " + (i.durationMs / 1000).toFixed(1) + "s"}
        </small>
        <ChevronRight />
      </summary>
      <IssueView issue={readIssue(i.issue)} />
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
                {tr("代理")} {n + 1} · {tr(state(s.status))}
              </b>
              {s.issue ? (
                <IssueView issue={readIssue(s.issue)} />
              ) : (
                s.message && "\n" + s.message
              )}
            </p>
          ))}
          <details>
            <summary>{tr("原始工具输出")}</summary>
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
                {i.exitCode != null && tr(" · 退出码 ") + i.exitCode}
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
  const { t: tr } = useLocale();
  if (!steps?.length) return null;
  const done = steps.filter((p) => p.status === "completed").length;
  return (
    <details className="steps" open={steps.length < 5 && done < steps.length}>
      <summary>
        <ListChecks />
        {tr("执行计划 ·")} {done}/{steps.length}
        <ChevronRight />
      </summary>
      {explanation && <p>{explanation}</p>}
      {steps.map((p, n) => (
        <div key={n}>
          {p.status === "completed" ? <CircleCheck /> : <span>{n + 1}</span>}
          <span>{p.step}</span>
          <small>{tr(state(p.status))}</small>
        </div>
      ))}
    </details>
  );
}
type TokenUsage = {
  last?: { totalTokens?: number; inputTokens?: number; outputTokens?: number };
  total?: { totalTokens?: number };
  modelContextWindow?: number | null;
};

export function Usage({ usage }: { usage?: TokenUsage | null }) {
  const { t: tr, locale } = useLocale();
  const id = useId();
  const button = useRef<HTMLButtonElement>(null);
  const panel = useRef<HTMLDivElement>(null);
  const [open, setOpen] = useState(false);
  const used = usage?.last?.totalTokens;
  const available = used !== undefined && Number.isFinite(used) && used >= 0;
  useLayoutEffect(() => {
    if (open && available && button.current && panel.current)
      return anchorPopover(button.current, panel.current, 284);
  }, [open, available]);

  if (!available) return <span className="usage-slot" aria-hidden="true" />;
  const limit = usage?.modelContextWindow;
  const percent =
    limit && Number.isFinite(limit) && limit > 0
      ? Math.min(100, Math.round((used * 100) / limit))
      : undefined;
  const tone =
    percent === undefined
      ? "unknown"
      : percent >= 90
        ? "critical"
        : percent >= 70
          ? "warning"
          : "normal";
  const count = used.toLocaleString(locale);
  const label = percent === undefined ? count + " tokens" : percent + "%";
  const rows = [
    [tr("本次输入"), usage?.last?.inputTokens],
    [tr("本次输出"), usage?.last?.outputTokens],
    [tr("累计用量"), usage?.total?.totalTokens],
  ] as const;
  return (
    <>
      <button
        ref={button}
        type="button"
        className="usage"
        popoverTarget={id}
        aria-expanded={open}
        aria-label={tr("查看上下文用量")}
        title={tr("查看上下文用量") + " · " + label}
        aria-description={label}
        data-tone={tone}
      >
        {percent !== undefined && (
          <svg viewBox="0 0 20 20" aria-hidden="true">
            <circle cx="10" cy="10" r="8" stroke="var(--line)" />
            <circle
              cx="10"
              cy="10"
              r="8"
              stroke="currentColor"
              pathLength="100"
              strokeDasharray={percent + " 100"}
              transform="rotate(-90 10 10)"
            />
          </svg>
        )}
        <span>
          {percent === undefined
            ? new Intl.NumberFormat(locale, {
                notation: "compact",
                maximumFractionDigits: 1,
              }).format(used) + " tokens"
            : label}
        </span>
      </button>
      {createPortal(
        <div
          id={id}
          ref={panel}
          className="usage-popover"
          popover="auto"
          role="group"
          data-tone={tone}
          aria-label={tr("上下文用量")}
          onToggle={(e) => setOpen(e.currentTarget.matches(":popover-open"))}
        >
          <div className="usage-title">
            <strong>{tr("上下文用量")}</strong>
            {percent !== undefined && <b>{label}</b>}
          </div>
          {percent !== undefined && (
            <progress aria-label={tr("上下文占用")} value={used} max={limit!} />
          )}
          <div className="usage-total">
            {count}
            {percent !== undefined && " / " + limit!.toLocaleString(locale)}{" "}
            tokens
          </div>
          <dl>
            {rows.map(
              ([name, value]) =>
                value !== undefined &&
                Number.isFinite(value) && (
                  <div key={name}>
                    <dt>{name}</dt>
                    <dd>{value.toLocaleString(locale)}</dd>
                  </div>
                ),
            )}
          </dl>
        </div>,
        document.body,
      )}
    </>
  );
}
