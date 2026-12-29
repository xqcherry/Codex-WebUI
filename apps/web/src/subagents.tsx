import { ExecutionStatus } from "./execution-status";
import { historyIssue, runPhase, runLabels, type ActiveRun } from "./execution";
import type { AppIssue } from "./issue";
import { actionError as receiptError } from "./issue";
import { IssueView, useIssue, useResource } from "./issue-view";
import {
  ArrowUp,
  Square,
  Network,
  ChevronRight,
  ArrowLeft,
} from "lucide-react";
import { CopyButton } from "./code";
import { ChatInput, Transcript } from "./conversation-pane";
import { useEffect, useState, useRef } from "react";
import { post, ReceiptUnknown, writeAction } from "./api";
import { useLocale } from "./i18n";
import { Item, Request } from "./messages";
import { outcome } from "./workspace";

type Agent = {
  id: string;
  parentId: string;
  nickname?: string;
  role?: string;
  title: string;
  status: "active" | "idle" | "systemError" | "notLoaded";
};
type Turn = {
  id: string;
  status: string;
  error?: AppIssue;
  items: any[];
};
type View = {
  children: Agent[];
  childrenCursor?: string | null;
  trail: Agent[];
  activeTurn?: string;
  history?: { data: Turn[]; nextCursor: string | null };
};

export function SubagentPanel({
  rootId,
  cwd,
  initialChild,
  connected,
  runs,
  requests,
}: {
  rootId: string;
  cwd: string;
  initialChild?: string;
  connected: boolean;
  runs: Record<
    string,
    ActiveRun & { subagentRoot?: string; turnId: string; items: any[] }
  >;
  requests: { key: string; kind?: string; params: { threadId: string } }[];
}) {
  const { t: tr } = useLocale();
  const positions = useRef(new Map<string, number>());
  const [browsing, browse] = useState(!initialChild);
  const [id, select] = useState(initialChild ?? "");
  const [older, addOlder] = useState<Turn[]>([]);
  const [children, addChildren] = useState<Agent[]>([]);
  const [olderCursor, moreOlder] = useState<string | null>();
  const [childrenCursor, moreChildren] = useState<string | null>();
  const [busy, wait] = useState(false);
  const [paging, setPaging] = useState(false);
  const [error, fail] = useIssue(id);
  const [draft, type] = useState<Record<string, string>>({});
  const [revision, refresh] = useState(0);
  const [unconfirmed, check] = useState<Record<string, AppIssue | undefined>>(
    {},
  );
  const unknown = unconfirmed[id];
  const run = runs[id]?.subagentRoot === rootId ? runs[id] : undefined;
  const { data: view, issue: readError } = useResource<View>(
    JSON.stringify([rootId, id]),
    (signal, report) =>
      post("subagents", { rootId, threadId: id || undefined }, signal, report),
    JSON.stringify([revision, run?.turnId]),
    { enabled: connected, pollMs: 3000 },
  );
  const parent = useResource<View>(
    rootId,
    (signal, report) => post("subagents", { rootId }, signal, report),
    revision,
    { enabled: connected && !!id, pollMs: 3000 },
  );
  const roots = (id ? parent.data : view)?.children ?? [];
  const pending = useRef<AbortController | undefined>(undefined);
  useEffect(() => {
    setPaging(false);
    return () => pending.current?.abort();
  }, [id, rootId, connected]);

  function open(threadId: string) {
    browse(!threadId);
    if (id === threadId) return;
    select(threadId);
    fail("");
    addOlder([]);
    addChildren([]);
    moreOlder(undefined);
    moreChildren(undefined);
  }
  async function paginate(kind: "history" | "children") {
    const cursor = kind === "history" ? historyCursor : branchCursor;
    if (!connected || !cursor || paging) return;
    const { signal } = (pending.current = new AbortController());
    setPaging(true);
    fail("");
    try {
      const data: View = await post(
        "subagents",
        {
          rootId,
          threadId: id || undefined,
          ...(kind === "history" ? { cursor } : { childrenCursor: cursor }),
        },
        signal,
        fail,
      );
      if (signal.aborted) return;
      if (kind === "children") {
        addChildren((old) => [...old, ...data.children]);
        moreChildren(data.childrenCursor ?? null);
      } else {
        addOlder((old) => [...(data.history?.data ?? []), ...old]);
        moreOlder(data.history?.nextCursor ?? null);
      }
    } catch (error) {
      fail(error);
    } finally {
      if (!signal.aborted) setPaging(false);
    }
  }
  async function action(op: "send" | "interrupt") {
    if (!id || !connected || busy || (op === "send" && !canSend)) return;
    wait(true);
    fail("");
    const text = draft[id]?.trim();
    try {
      const out = await writeAction({
        op,
        cwd,
        threadId: id,
        subagentRoot: rootId,
        ...(op === "send"
          ? { text }
          : { turnId: run?.turnId || view?.activeTurn }),
      });
      if (out.issue || out.failure) {
        if (!out.rejected && op === "send") {
          check((old) => ({ ...old, [id]: receiptError(out).issue }));
          return;
        }
        throw receiptError(out);
      }
      if (op === "send")
        type((old) => (old[id] === draft[id] ? { ...old, [id]: "" } : old));
      refresh((n) => n + 1);
    } catch (error) {
      if (op === "send" && error instanceof ReceiptUnknown)
        check((old) => ({ ...old, [id]: error.issue }));
      else fail(error);
    } finally {
      wait(false);
    }
  }

  const agent = view?.trail.at(-1);
  const canSend =
    !!agent &&
    agent.status !== "active" &&
    !run &&
    !view?.activeTurn &&
    !busy &&
    !unknown &&
    !readError &&
    connected;
  const historyCursor =
    olderCursor === undefined ? view?.history?.nextCursor : olderCursor;
  const branchCursor =
    childrenCursor === undefined ? view?.childrenCursor : childrenCursor;
  const turnsById = new Map(
    [...older, ...(view?.history?.data ?? [])].map((turn) => [turn.id, turn]),
  );
  if (run?.turnId)
    turnsById.set(run.turnId, {
      id: run.turnId,
      status: "inProgress",
      items: run.items,
    });
  const label = (row: Agent) => row.nickname || row.title || row.id.slice(0, 8);

  const statusName = (row: Agent) =>
    tr(
      runs[row.id]?.subagentRoot === rootId
        ? runLabels[runPhase(runs[row.id])]
        : row.status === "active"
          ? "执行中"
          : row.status === "systemError"
            ? "原生线程异常"
            : row.status === "notLoaded"
              ? "尚未加载"
              : "当前未运行",
    );
  const trail = view?.trail ?? [];
  const merged = (rows: Agent[]) => [
    ...new Map(rows.map((row) => [row.id, row])).values(),
  ];
  const top = merged([
    ...roots,
    ...(!id ? children : []),
    ...trail.slice(0, 1),
  ]);
  const branch = merged([...(view?.children ?? []), ...children]);
  function rowButton(row: Agent, depth = 0) {
    return (
      <button
        key={row.id}
        disabled={busy || paging}
        aria-pressed={id === row.id}
        style={{ paddingInlineStart: 10 + Math.min(depth, 4) * 12 }}
        onClick={() => open(row.id)}
      >
        <b>{label(row)}</b>
        <span>{row.title !== label(row) ? row.title : row.role}</span>
        <small data-state={row.status}>
          {statusName(row)}
          {row.role && row.title !== label(row) ? " · " + row.role : ""}
        </small>
      </button>
    );
  }
  const example = tr(
    "请启动两个只读子代理，分别检查代码质量和测试覆盖率，最后汇总结论。",
  );
  const canStop =
    !!(run?.turnId || view?.activeTurn) && (!run || runPhase(run) !== "failed");
  return (
    <section className="subagents-panel" data-browse={browsing}>
      <div className="agent-navigation">
        <button
          className="agent-back"
          disabled={busy || paging}
          onClick={() => browse(true)}
          aria-label={tr("返回列表")}
        >
          <ArrowLeft size={16} />
        </button>
        <nav aria-label={tr("子代理路径")}>
          <button disabled={!id || busy || paging} onClick={() => open("")}>
            {tr("主对话")}
          </button>
          {trail.map((row) => (
            <button
              key={row.id}
              disabled={row.id === id || busy || paging}
              onClick={() => open(row.id)}
            >
              <ChevronRight size={14} />
              <span>{label(row)}</span>
            </button>
          ))}
        </nav>
      </div>
      <IssueView
        issue={error ?? readError ?? (id ? parent.issue : undefined)}
      />
      <div className="agent-split">
        <div className="subagent-list">
          {top.map((row) => (
            <div key={row.id}>
              {rowButton(row)}
              {id && row.id === trail[0]?.id && (
                <>
                  {trail.slice(1).map((child, i) => rowButton(child, i + 1))}
                  {branch.map((child) => rowButton(child, trail.length))}
                </>
              )}
            </div>
          ))}
          {branchCursor && (
            <button
              disabled={busy || paging}
              onClick={() => paginate("children")}
            >
              {tr("加载更多子代理")}
            </button>
          )}
          {view && !id && !top.length && (
            <div className="chat-empty">
              <Network size={24} />
              <b>{tr("当前对话没有已发现的子代理")}</b>
              <span>{example}</span>
              <CopyButton text={example} />
            </div>
          )}
          {!view && !error && !readError && browsing && (
            <p role="status">{tr("正在读取子代理…")}</p>
          )}
        </div>
        <div className="agent-conversation">
          {!agent && !error && !readError && (
            <div className="chat-empty">
              <Network size={26} />
              <b>{tr(id ? "正在读取子代理…" : "选择子代理查看对话")}</b>
              <span>
                {tr("追问在此子代理中以只读方式执行，不会向主对话发送消息")}
              </span>
            </div>
          )}
          {agent && (
            <>
              <div className="chat-heading">
                <strong>{label(agent)}</strong>
                <small>{statusName(agent)}</small>
              </div>
              <Transcript
                key={id}
                thread={id}
                memory={positions.current}
                label={tr("子代理对话")}
                className="subagent-history"
              >
                {historyCursor && (
                  <button
                    disabled={busy || paging}
                    onClick={() => paginate("history")}
                  >
                    {tr("加载更多历史")}
                  </button>
                )}
                {[...turnsById.values()].map((turn) => (
                  <div className="agent-turn" key={turn.id}>
                    {run?.turnId === turn.id ? (
                      <ExecutionStatus
                        run={run}
                        connected={connected}
                        request={
                          requests.find((r) => r.params.threadId === id)?.kind
                        }
                      />
                    ) : historyIssue(turn) ? (
                      <IssueView issue={historyIssue(turn)} />
                    ) : (
                      <small>
                        {turn.status === "inProgress"
                          ? tr("执行中")
                          : tr(outcome(turn.status))}
                      </small>
                    )}
                    {turn.items.map((item) => (
                      <Item key={item.id} item={item} />
                    ))}
                  </div>
                ))}
                {requests
                  .filter((req) => req.params.threadId === id)
                  .map((req) => (
                    <Request
                      key={req.key}
                      req={req}
                      cwd={cwd}
                      title={label(agent)}
                      fail={(e: Error) => fail(e)}
                    />
                  ))}
              </Transcript>
              <form
                className="chat-composer"
                onSubmit={(e) => {
                  e.preventDefault();
                  void action("send");
                }}
              >
                <ChatInput
                  aria-label={tr("子代理追问")}
                  placeholder={tr("子代理追问")}
                  maxLength={120000}
                  value={draft[id] ?? ""}
                  onChange={(e) => {
                    const value = e.currentTarget.value;
                    type((old) => ({ ...old, [id]: value }));
                  }}
                />
                {unknown && (
                  <IssueView issue={unknown}>
                    <button
                      type="button"
                      disabled={!!readError || !connected}
                      onClick={() =>
                        check((old) => ({ ...old, [id]: undefined }))
                      }
                    >
                      {tr("已核对历史")}
                    </button>
                  </IssueView>
                )}
                <div className="chat-tools">
                  <small>
                    {tr("追问在此子代理中以只读方式执行，不会向主对话发送消息")}
                  </small>
                  {canStop ? (
                    <button
                      key="stop"
                      className="solid"
                      type="button"
                      aria-label={tr("停止子轮次")}
                      title={tr("停止子轮次")}
                      disabled={!connected || busy}
                      onClick={() => action("interrupt")}
                    >
                      <Square size={14} fill="currentColor" />
                    </button>
                  ) : (
                    <button
                      key="send"
                      type="submit"
                      className="solid"
                      aria-label={tr("发送只读追问")}
                      title={tr("发送只读追问")}
                      disabled={!canSend || !draft[id]?.trim()}
                    >
                      <ArrowUp size={18} />
                    </button>
                  )}
                </div>
              </form>
            </>
          )}
        </div>
      </div>
    </section>
  );
}
