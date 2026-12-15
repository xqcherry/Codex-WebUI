import { useEffect, useRef, useState } from "react";
import { lookupReceipt, post, ReceiptUnknown, writeAction } from "./api";
import { displayPath, type Project } from "./dialogs";
import { useLocale } from "./i18n";
import type {
  TaskStatus,
  TaskSummary,
} from "../../../packages/protocol/src/local-threads.mts";

type Task = TaskSummary & { model?: string; effort?: string };
type Page = { items: Task[]; nextCursor: string | null };
const statuses = {
  needsYou: "需要处理",
  working: "执行中",
  ready: "就绪",
  inactive: "非活动",
} as const satisfies Record<TaskStatus, string>;
const filters = ["all", ...Object.keys(statuses)] as ("all" | TaskStatus)[];

export function AgentTasks({
  cwd,
  projects,
  home,
  connected,
  revision,
  waiting,
  running,
  open,
  create,
  history,
}: {
  cwd: string;
  projects: Project[];
  home?: string;
  connected: boolean;
  revision: number;
  waiting: string[];
  running: Readonly<
    Record<
      string,
      { turnId?: string; model?: string; actualModel?: string; effort?: string }
    >
  >;
  open: (cwd: string, id: string, waiting: boolean) => void;
  create: (cwd?: string) => void;
  history: () => void;
}) {
  const { t: tr, locale } = useLocale();
  const [page, setPage] = useState<Page>();
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [retry, reread] = useState(0);
  const [group, setGroup] = useState("project");
  const [query, search] = useState("");
  const [filter, setFilter] = useState<(typeof filters)[number]>("all");
  const [preferred, setPreferred] = useState("");
  const [writing, setWriting] = useState(false);
  const [receipt, rememberReceipt] = useState("");
  const [actionError, setActionError] = useState("");
  const controller = useRef<AbortController>(undefined);
  const buttons = useRef(new Map<string, HTMLButtonElement>());
  useEffect(() => {
    setPage(undefined);
    setError("");
    setLoading(connected);
    if (!connected) return;
    const request = new AbortController();
    controller.current = request;
    const timer = setTimeout(
      () =>
        post("agent-tasks", { query }, request.signal).then(
          (result: Page) => {
            if (!request.signal.aborted) {
              setPage(result);
              setLoading(false);
            }
          },
          (e: Error) => {
            if (!request.signal.aborted) {
              setError(e.message);
              setLoading(false);
            }
          },
        ),
      160,
    );
    return () => {
      clearTimeout(timer);
      request.abort();
      controller.current = undefined;
    };
  }, [connected, revision, retry, query]);

  async function more() {
    const request = controller.current;
    if (!page?.nextCursor || !request || loading) return;
    setLoading(true);
    setError("");
    try {
      const next: Page = await post(
        "agent-tasks",
        { cursor: page.nextCursor, query },
        request.signal,
      );
      if (!request.signal.aborted)
        setPage({
          ...next,
          items: [
            ...new Map(
              [...page.items, ...next.items].map((row) => [row.id, row]),
            ).values(),
          ],
        });
    } catch (e) {
      if (!request.signal.aborted) setError((e as Error).message);
    } finally {
      if (!request.signal.aborted) setLoading(false);
    }
  }
  const paths = new Map(
    projects.filter((p) => p.available).map((p) => [p.cwd, p]),
  );
  const pending = new Set(waiting);
  function status(task: Task): TaskStatus {
    if (!connected) return "inactive";
    if (pending.has(task.id)) return "needsYou";
    if (running[task.id]) return "working";
    return task.taskStatus;
  }
  const label = (row: Task) =>
    row.name || row.preview.split("\n")[0] || tr("未命名任务");
  const rows = (page?.items ?? []).filter((row) => paths.has(row.cwd));
  function taskModel(row: Task) {
    const active = running[row.id];
    return active?.actualModel ?? active?.model ?? row.model;
  }
  const counts = {
    all: rows.length,
    needsYou: 0,
    working: 0,
    ready: 0,
    inactive: 0,
  };
  const groups = new Map<string, Task[]>();
  for (const row of rows) {
    const state = status(row);
    counts[state]++;
    if (filter !== "all" && state !== filter) continue;
    const category =
      group === "status"
        ? state
        : group === "model"
          ? (taskModel(row) ?? tr("未知"))
          : group === "project"
            ? (paths.get(row.cwd)?.worktreeOf ?? row.cwd)
            : row.cwd;
    if (!groups.has(category)) groups.set(category, []);
    groups.get(category)!.push(row);
  }
  const ordered = [...groups.values()].flat();
  const selected = ordered.find((row) => row.id === preferred) ?? ordered[0];
  const live = selected && running[selected.id];
  const model = selected && taskModel(selected);
  const effort = live?.effort ?? selected?.effort;
  const dates = new Intl.DateTimeFormat(locale, {
    dateStyle: "medium",
    timeStyle: "short",
  });
  const timestamp = (row: Task) => dates.format(new Date(row.updatedAt));
  const openTask = (row: Task) => open(row.cwd, row.id, pending.has(row.id));
  async function execute(op?: "archive" | "interrupt") {
    if (!connected || writing || (!receipt && (!op || !selected))) return;
    setWriting(true);
    setActionError("");
    try {
      const result = receipt
        ? await lookupReceipt(receipt)
        : await writeAction({
            op,
            threadId: selected!.id,
            cwd: selected!.cwd,
            turnId: op === "interrupt" ? live?.turnId : undefined,
          });
      rememberReceipt("");
      if (result.failure) throw Error(result.failure);
      reread((n) => n + 1);
    } catch (e) {
      if (e instanceof ReceiptUnknown) rememberReceipt(e.key);
      setActionError((e as Error).message);
    } finally {
      setWriting(false);
    }
  }
  const filterLabel = (key: (typeof filters)[number]) =>
    key === "all" ? tr("全部任务") : tr(statuses[key]);
  const groupedByPath = group === "project" || group === "directory";
  return (
    <section className="agent-tasks">
      <div className="agent-task-controls">
        <div role="group" aria-label={tr("按任务状态筛选")}>
          {filters.map((key) => (
            <button
              key={key}
              aria-pressed={filter === key}
              onClick={() => setFilter(key)}
            >
              {filterLabel(key)} <span>{counts[key]}</span>
            </button>
          ))}
        </div>
        <label>
          {tr("搜索任务")}
          <input
            type="search"
            value={query}
            maxLength={512}
            onChange={(event) => search(event.currentTarget.value)}
          />
        </label>
        <label>
          {tr("分组")}
          <select
            aria-label={tr("分组")}
            value={group}
            onChange={(event) => setGroup(event.currentTarget.value)}
          >
            <option value="project">{tr("项目")}</option>
            <option value="directory">{tr("目录")}</option>
            <option value="status">{tr("状态")}</option>
            <option value="model">{tr("模型")}</option>
          </select>
        </label>
        <button
          disabled={!connected || loading}
          onClick={() => reread((n) => n + 1)}
        >
          {tr("刷新任务")}
        </button>
        <button
          className="solid"
          onClick={() =>
            create(selected?.cwd ?? (paths.has(cwd) ? cwd : undefined))
          }
        >
          {tr("新对话")}
        </button>
        <button onClick={history}>{tr("恢复历史对话")}</button>
      </div>
      {!connected && <p role="status">{tr("等待本机连接，请检查连接状态")}</p>}
      {error && <p role="alert">{tr(error)}</p>}
      {actionError && <p role="alert">{tr(actionError)}</p>}
      {receipt && (
        <button disabled={writing || !connected} onClick={() => void execute()}>
          {tr("核对任务操作回执")}
        </button>
      )}
      {loading && <p role="status">{tr("正在读取任务…")}</p>}
      {connected && page && !ordered.length && (
        <p role="status">{tr("已加载的任务中没有符合条件的会话。")}</p>
      )}
      {!!ordered.length && selected && (
        <div className="agent-task-grid">
          <div className="agent-task-list">
            {[...groups].map(([key, items]) => (
              <section key={key}>
                <h3 title={groupedByPath ? key : undefined}>
                  {groupedByPath
                    ? displayPath(key, home)
                    : group === "status"
                      ? filterLabel(key as TaskStatus)
                      : key}
                </h3>
                {items.map((row) => (
                  <button
                    key={row.id}
                    ref={(button) => {
                      if (button) buttons.current.set(row.id, button);
                      else buttons.current.delete(row.id);
                    }}
                    aria-pressed={selected.id === row.id}
                    onClick={() => setPreferred(row.id)}
                    onDoubleClick={() => openTask(row)}
                    onKeyDown={(event) => {
                      if (event.key === "Enter") {
                        event.preventDefault();
                        openTask(row);
                      } else if (
                        event.key === "ArrowDown" ||
                        event.key === "ArrowUp"
                      ) {
                        const i = ordered.findIndex((r) => r.id === row.id);
                        const next =
                          ordered[i + (event.key === "ArrowDown" ? 1 : -1)];
                        if (!next) return;
                        event.preventDefault();
                        setPreferred(next.id);
                        buttons.current.get(next.id)?.focus();
                      }
                    }}
                  >
                    <strong>{label(row)}</strong>
                    <small>
                      {filterLabel(status(row))} · {timestamp(row)}
                    </small>
                  </button>
                ))}
              </section>
            ))}
          </div>
          <section className="agent-task-details" aria-label={tr("任务详情")}>
            <h3>{label(selected)}</h3>
            <dl className="session-status-details">
              <div>
                <dt>{tr("状态")}</dt>
                <dd>{filterLabel(status(selected))}</dd>
              </div>
              <div>
                <dt>{tr("项目")}</dt>
                <dd>{displayPath(selected.cwd, home)}</dd>
              </div>
              <div>
                <dt>{tr("更新时间")}</dt>
                <dd>{timestamp(selected)}</dd>
              </div>
              <div>
                <dt>{tr("模型")}</dt>
                <dd>{model ?? tr("未知")}</dd>
              </div>
              <div>
                <dt>{tr("推理强度")}</dt>
                <dd>{effort ?? tr("未知")}</dd>
              </div>
              {selected.preview && (
                <div>
                  <dt>{tr("提示语预览")}</dt>
                  <dd>{selected.preview}</dd>
                </div>
              )}
            </dl>
            <div className="agent-task-controls">
              <button className="solid" onClick={() => openTask(selected)}>
                {tr("打开对话")}
              </button>
              {live?.turnId ? (
                <button
                  disabled={writing || !!receipt || !connected}
                  onClick={() => void execute("interrupt")}
                >
                  {tr("停止")}
                </button>
              ) : (
                status(selected) !== "working" &&
                status(selected) !== "needsYou" && (
                  <button
                    disabled={writing || !!receipt || !connected}
                    onClick={() => void execute("archive")}
                  >
                    {tr("归档")}
                  </button>
                )
              )}
            </div>
          </section>
        </div>
      )}
      {page?.nextCursor && (
        <div className="agent-task-controls">
          <small>{tr("筛选和计数基于已加载的任务。")}</small>
          <button disabled={loading || !connected} onClick={more}>
            {tr("加载更多")}
          </button>
        </div>
      )}
    </section>
  );
}
