import { useEffect, useState } from "react";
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
  error?: { message?: string };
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
  runs: Record<string, { subagentRoot?: string; turnId: string; items: any[] }>;
  requests: { key: string; params: { threadId: string } }[];
}) {
  const { t: tr } = useLocale();
  const [id, select] = useState(initialChild ?? "");
  const [loaded, show] = useState<{ id: string; view: View }>();
  const [older, addOlder] = useState<Turn[]>([]);
  const [children, addChildren] = useState<Agent[]>([]);
  const [olderCursor, moreOlder] = useState<string | null>();
  const [childrenCursor, moreChildren] = useState<string | null>();
  const [busy, wait] = useState(false);
  const [paging, setPaging] = useState(false);
  const [error, fail] = useState("");
  const [draft, type] = useState<Record<string, string>>({});
  const [revision, refresh] = useState(0);
  const [unknown, check] = useState(false);
  const run = runs[id]?.subagentRoot === rootId ? runs[id] : undefined;
  const signature = run?.turnId;
  const view = loaded?.id === id ? loaded.view : undefined;

  useEffect(() => {
    if (!connected) return;
    const controller = new AbortController();
    const { signal } = controller;
    let reading = false;
    function load() {
      if (reading || document.hidden) return;
      reading = true;
      post("subagents", { rootId, threadId: id || undefined }, signal)
        .then((data: View) => {
          if (!signal.aborted) show({ id, view: data });
        })
        .catch((error: Error) => {
          if (!signal.aborted) fail(error.message);
        })
        .finally(() => {
          reading = false;
        });
    }
    load();
    const timer = setInterval(load, 3000);
    return () => {
      controller.abort();
      clearInterval(timer);
    };
  }, [rootId, id, connected, revision, signature]);

  function open(threadId: string) {
    select(threadId);
    show(undefined);
    fail("");
    check(false);
    addOlder([]);
    addChildren([]);
    moreOlder(undefined);
    moreChildren(undefined);
  }
  async function paginate(kind: "history" | "children") {
    const cursor = kind === "history" ? historyCursor : branchCursor;
    if (!connected || !cursor || paging) return;
    setPaging(true);
    fail("");
    try {
      const data: View = await post("subagents", {
        rootId,
        threadId: id || undefined,
        ...(kind === "history" ? { cursor } : { childrenCursor: cursor }),
      });
      if (kind === "children") {
        addChildren((old) => [...old, ...data.children]);
        moreChildren(data.childrenCursor ?? null);
      } else {
        addOlder((old) => [...(data.history?.data ?? []), ...old]);
        moreOlder(data.history?.nextCursor ?? null);
      }
    } catch (error) {
      fail((error as Error).message);
    } finally {
      setPaging(false);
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
      if (out.failure) {
        if (!out.rejected && op === "send") check(true);
        throw new Error(out.failure);
      }
      if (op === "send") type((old) => ({ ...old, [id]: "" }));
      refresh((n) => n + 1);
    } catch (error) {
      if (op === "send" && error instanceof ReceiptUnknown) check(true);
      fail((error as Error).message);
    } finally {
      wait(false);
    }
  }

  const agent = view?.trail.at(-1);
  const canSend =
    !!agent &&
    agent.status !== "active" &&
    !run &&
    !busy &&
    !unknown &&
    connected;
  const historyCursor =
    olderCursor === undefined ? view?.history?.nextCursor : olderCursor;
  const branchCursor =
    childrenCursor === undefined ? view?.childrenCursor : childrenCursor;
  const turnsById = new Map(
    [...older, ...(view?.history?.data ?? [])].map((turn) => [turn.id, turn]),
  );
  if (run?.turnId && run.items.length)
    turnsById.set(run.turnId, {
      id: run.turnId,
      status: "inProgress",
      items: run.items,
    });
  const label = (row: Agent) => row.nickname || row.title || row.id.slice(0, 8);

  return (
    <section className="defaultsPanel subagents-panel">
      <nav className="goal-actions" aria-label={tr("子代理路径")}>
        <button disabled={!id || busy || paging} onClick={() => open("")}>
          {tr("主对话")}
        </button>
        {view?.trail.map((row) => (
          <button
            key={row.id}
            disabled={row.id === id || busy || paging}
            onClick={() => open(row.id)}
          >
            {label(row)}
          </button>
        ))}
      </nav>
      {error && <p role="alert">{tr(error)}</p>}
      {!view && !error && <p role="status">{tr("正在读取子代理…")}</p>}
      {view && !id && !view.children.length && (
        <p>{tr("当前对话没有已发现的子代理。")}</p>
      )}
      <div className="subagent-list">
        {[
          ...new Map(
            [...(view?.children ?? []), ...children].map((row) => [
              row.id,
              row,
            ]),
          ).values(),
        ].map((row) => (
          <button
            key={row.id}
            disabled={busy || paging}
            onClick={() => open(row.id)}
          >
            <b>{label(row)}</b> <small>{row.role}</small>
            <span>{row.title}</span>
          </button>
        ))}
      </div>
      {branchCursor && (
        <button disabled={busy || paging} onClick={() => paginate("children")}>
          {tr("加载更多子代理")}
        </button>
      )}
      {agent && (
        <>
          <strong>{label(agent)}</strong>
          <small>
            {agent.status === "active"
              ? tr("执行中")
              : agent.status === "systemError"
                ? tr("原生线程异常")
                : agent.status === "notLoaded"
                  ? tr("尚未加载")
                  : tr("当前未运行")}
          </small>
          {historyCursor && (
            <button
              disabled={busy || paging}
              onClick={() => paginate("history")}
            >
              {tr("加载更多历史")}
            </button>
          )}
          <section className="subagent-history" aria-label={tr("子代理对话")}>
            {[...turnsById.values()].map((turn) => (
              <article key={turn.id}>
                <small>
                  {turn.status === "inProgress"
                    ? tr("执行中")
                    : tr(outcome(turn.status))}
                </small>
                {turn.error?.message && (
                  <p role="alert">{turn.error.message}</p>
                )}
                {turn.items.map((item) => (
                  <Item key={item.id} item={item} />
                ))}
              </article>
            ))}
          </section>
          {requests
            .filter((req) => req.params.threadId === id)
            .map((req) => (
              <Request
                key={req.key}
                req={req}
                cwd={cwd}
                title={label(agent)}
                fail={(e: Error) => fail(e.message)}
              />
            ))}
          <form
            onSubmit={(event) => {
              event.preventDefault();
              void action("send");
            }}
          >
            <textarea
              aria-label={tr("子代理追问")}
              rows={3}
              maxLength={120000}
              value={draft[id] ?? ""}
              onChange={(event) =>
                type((old) => ({ ...old, [id]: event.target.value }))
              }
            />
            <small>
              {tr("追问在此子代理中以只读方式执行，不会向主对话发送消息。")}
            </small>
            {unknown && <p>{tr("请先核对历史，再决定是否重新发送。")}</p>}
            <div className="goal-actions">
              <button
                className="solid"
                disabled={!canSend || !draft[id]?.trim()}
              >
                {tr("发送只读追问")}
              </button>
              {(run?.turnId || view?.activeTurn) && (
                <button
                  type="button"
                  disabled={!connected || busy}
                  onClick={() => action("interrupt")}
                >
                  {tr("停止子轮次")}
                </button>
              )}
            </div>
          </form>
        </>
      )}
      <button
        disabled={!connected || paging || busy}
        onClick={() => {
          fail("");
          if (unknown) show(undefined);
          check(false);
          refresh((n) => n + 1);
        }}
      >
        {tr("重新读取")}
      </button>
    </section>
  );
}
