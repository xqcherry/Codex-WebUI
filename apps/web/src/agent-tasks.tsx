import { AppError, actionError as receiptError, type AppIssue } from "./issue";
import { runPhase, runLabels } from "./execution";
import { IssueView, useIssue } from "./issue-view";
import { usePanels, usePanelData, useSlow } from "./panel-cache";
import { ToolEmpty } from "./tool-panel";
import { MoreActions } from "./more-actions";
import { ChoiceMenu } from "./select";
import { Search, ArrowLeft } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { lookupReceipt, post, ReceiptUnknown, writeAction } from "./api";
import { displayPath, type Project } from "./dialogs";
import { useLocale } from "./i18n";
import { ThreadDelete } from "./thread-delete";
import type {
  TaskStatus,
  TaskSummary,
} from "../../../packages/protocol/src/local-threads.mts";

type Task = TaskSummary & { model?: string; effort?: string };
type Page = { items: Task[]; nextCursor: string | null };
type TaskTarget = { cwd: string; threadId: string };
type TaskWrite = TaskTarget &
  (
    | { op: "rename"; text: string }
    | { op: "fork" | "archive" }
    | { op: "interrupt"; turnId: string }
  );
type TaskReceipt = { key: string; op: TaskWrite["op"]; cwd: string };
export type TaskTransaction = { busy: boolean; receipt?: TaskReceipt };
type Edit = { kind: "rename" | "fork"; id: string; name: string };
type DisplayStatus = TaskStatus | keyof typeof runLabels;
const statuses = {
  needsYou: "需要处理",
  ...runLabels,
  ready: "就绪",
  inactive: "非活动",
} as const satisfies Record<DisplayStatus, string>;
const filters = ["all", ...Object.keys(statuses)] as ("all" | DisplayStatus)[];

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
  worktrees,
  history,
  transaction,
  track,
  deleteAvailable,
  hasDraft,
  deleted,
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
      {
        issue?: AppIssue;
        turnId?: string;
        model?: string;
        actualModel?: string;
        effort?: string;
      }
    >
  >;
  open: (cwd: string, id: string, waiting: boolean) => void;
  create: (cwd?: string) => void;
  worktrees: (cwd: string) => void;
  history: () => void;
  transaction: TaskTransaction;
  track: (transaction: TaskTransaction) => void;
  deleteAvailable: boolean;
  hasDraft: (threadId: string) => boolean;
  deleted: () => void;
}) {
  const { t: tr, locale } = useLocale();
  const cache = usePanels();
  const [input, typeQuery] = useState("");
  const [query, search] = useState("");
  const resource = cache.resource<Page>("agent-tasks", { query }, revision);
  const [page, setPage] = usePanelData(resource.peek);
  const [loading, setLoading] = useState(false);
  const [error, setError, recovered] = useIssue(resource.key);
  const { busy: writing, receipt } = transaction;
  const [retry, bump] = useState(0);
  const slow = useSlow(loading);
  function invalidate() {
    cache.invalidate("agent-tasks");
    bump((n) => n + 1);
  }
  // A focus event can follow changes made in another native client. Use
  // the existing cache TTL and never restart a failed poll just on focus.
  useEffect(() => {
    function focus() {
      if (connected && !error && !loading && !writing && !document.hidden)
        bump((n) => n + 1);
    }
    window.addEventListener("focus", focus);
    return () => window.removeEventListener("focus", focus);
  }, [connected, error, loading, writing]);
  useEffect(() => {
    if (input === query) return;
    const timer = setTimeout(() => search(input), 160);
    return () => clearTimeout(timer);
  }, [input, query]);
  const [group, setGroup] = useState("project");
  const [project, setProject] = useState("");
  const [sort, setSort] = useState("recent");
  const [details, showDetails] = useState(false);
  const [filter, setFilter] = useState<(typeof filters)[number]>("all");
  const [preferred, setPreferred] = useState("");
  const [actionError, setActionError] = useIssue();
  const [edit, setEdit] = useState<Edit>();
  const [deleteTarget, setDeleteTarget] = useState<string>();
  const [deleteDone, setDeleteDone] = useState(false);
  const [renamed, setRenamed] = useState(false);
  const [forked, setForked] = useState<TaskTarget>();
  const inFlight = useRef(false);
  const controller = useRef<AbortController>(undefined);
  const depth = useRef({ query, pages: 1 });
  const buttons = useRef(new Map<string, HTMLButtonElement>());
  useEffect(() => {
    if (depth.current.query !== query) setPage(resource.peek());
    setError("");
    setLoading(connected);
    if (!connected) return;
    const request = new AbortController();
    controller.current = request;
    // Rebuild previously expanded pages from the new cursor chain. Keep the
    // displayed rows mounted until the replacement is complete.
    async function refreshPage() {
      if (depth.current.query !== query) depth.current = { query, pages: 1 };
      let result = await resource.read(request.signal, setError);
      for (let i = 1; i < depth.current.pages && result.nextCursor; i++) {
        if (request.signal.aborted) return result;
        result = await append(result, request.signal);
      }
      return result;
    }
    refreshPage().then(
      (result: Page) => {
        if (!request.signal.aborted) {
          setPage(result);
          setLoading(false);
        }
      },
      (e: Error) => {
        if (!request.signal.aborted) {
          setError(e);
          setLoading(false);
        }
      },
    );
    return () => {
      request.abort();
      controller.current = undefined;
    };
  }, [cache, connected, revision, retry, query, recovered]);

  async function append(first: Page, signal: AbortSignal): Promise<Page> {
    const next: Page = await post(
      "agent-tasks",
      { cursor: first.nextCursor, query },
      signal,
      setError,
    );
    return {
      ...next,
      items: [
        ...new Map(
          [...first.items, ...next.items].map((row) => [row.id, row]),
        ).values(),
      ],
    };
  }
  async function more() {
    const request = controller.current;
    if (!page?.nextCursor || !request || loading || error) return;
    setLoading(true);
    setError("");
    try {
      const result = await append(page, request.signal);
      if (!request.signal.aborted) {
        depth.current.pages++;
        setPage(result);
      }
    } catch (e) {
      if (!request.signal.aborted) setError(e);
    } finally {
      if (!request.signal.aborted) setLoading(false);
    }
  }
  const paths = new Map(
    projects.filter((p) => p.available).map((p) => [p.cwd, p]),
  );
  const pending = new Set(waiting);
  function status(task: Task): DisplayStatus {
    if (!connected) return "inactive";
    if (pending.has(task.id)) return "needsYou";
    if (running[task.id]) return runPhase(running[task.id]);
    return task.taskStatus;
  }
  const label = (row: Task) =>
    row.name || row.preview.split("\n")[0] || tr("未命名任务");
  const rows = (page?.items ?? [])
    .filter(
      (row) =>
        paths.has(row.cwd) && (!paths.has(project) || row.cwd === project),
    )
    .sort((a, b) =>
      sort === "name"
        ? label(a).localeCompare(label(b), locale)
        : (sort === "recent" ? 1 : -1) * b.updatedAt.localeCompare(a.updatedAt),
    );
  function taskModel(row: Task) {
    const active = running[row.id];
    return active?.actualModel ?? active?.model ?? row.model;
  }
  const counts = {
    all: rows.length,
    needsYou: 0,
    working: 0,
    failed: 0,
    retrying: 0,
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
  const target = selected && { threadId: selected.id, cwd: selected.cwd };
  const state = selected && status(selected);
  const available =
    input === query && connected && !loading && !error && !writing && !receipt;
  const editable =
    available && !live && state !== "working" && state !== "needsYou";
  const activeEdit = edit && edit.id === selected?.id ? edit : undefined;
  function chooseTask(id: string) {
    if (id !== selected?.id) setEdit(undefined);
    setPreferred(id);
    showDetails(true);
  }
  async function execute(action?: TaskWrite) {
    if (!connected || writing || inFlight.current || (!receipt && !action))
      return;
    const info = receipt ?? action!;
    inFlight.current = true;
    track({ busy: true, receipt });
    setActionError("");
    setRenamed(false);
    setForked(undefined);
    let unresolved: TaskReceipt | undefined;
    try {
      const result = receipt
        ? await lookupReceipt(receipt.key)
        : await writeAction(action!);
      if (result.issue || result.failure) throw receiptError(result);
      if (info.op === "fork") {
        if (typeof result.threadId !== "string")
          throw new AppError("git.branchUnconfirmed");
        setForked({ cwd: info.cwd, threadId: result.threadId });
      }
      setRenamed(info.op === "rename");
      setEdit(undefined);
      invalidate();
    } catch (e) {
      if (e instanceof ReceiptUnknown)
        unresolved = { key: e.key, cwd: info.cwd, op: info.op };
      setActionError(e);
    } finally {
      inFlight.current = false;
      track({ busy: false, receipt: unresolved });
    }
  }
  const filterLabel = (key: (typeof filters)[number]) =>
    key === "all" ? tr("全部任务") : tr(statuses[key]);
  const groupedByPath = group === "project" || group === "directory";
  if (deleteTarget)
    return (
      <section className="agent-tasks" aria-label={tr("永久删除任务对话")}>
        <h3>{tr("永久删除任务对话")}</h3>
        <ThreadDelete
          key={deleteTarget}
          id={deleteTarget}
          hasDraft={hasDraft(deleteTarget)}
          memberHasDraft={hasDraft}
          close={() => setDeleteTarget(undefined)}
          deleted={() => {
            setPage(undefined);
            setDeleteTarget(undefined);
            setPreferred("");
            setDeleteDone(true);
            invalidate();
            deleted();
          }}
        />
      </section>
    );
  return (
    <section className="agent-tasks" data-detail={details && !!selected}>
      <div className="agent-task-controls">
        <div role="group" aria-label={tr("按任务状态筛选")}>
          {filters
            .filter(
              (key) =>
                !["retrying", "failed"].includes(key) ||
                key === filter ||
                counts[key],
            )
            .map((key) => (
              <button
                key={key}
                aria-pressed={filter === key}
                onClick={() => setFilter(key)}
              >
                {filterLabel(key)} <span>{counts[key]}</span>
              </button>
            ))}
        </div>
        <label className="task-search">
          <Search size={15} aria-hidden />
          <input
            type="search"
            aria-label={tr("搜索任务")}
            placeholder={tr("搜索任务")}
            value={input}
            maxLength={512}
            onChange={(e) => typeQuery(e.currentTarget.value)}
          />
        </label>
        <ChoiceMenu
          label={tr("按项目筛选")}
          value={paths.has(project) ? project : ""}
          change={setProject}
          choices={[
            ["", tr("所有项目")],
            ...Array.from(
              paths.keys(),
              (path) => [path, displayPath(path, home)] as const,
            ),
          ]}
        />
        <ChoiceMenu
          label={tr("分组")}
          value={group}
          change={setGroup}
          renderValue={(text) => tr("分组") + " · " + text}
          choices={[
            ["project", tr("项目")],
            ["directory", tr("目录")],
            ["status", tr("状态")],
            ["model", tr("模型")],
          ]}
        />
        <ChoiceMenu
          label={tr("任务排序")}
          value={sort}
          change={setSort}
          choices={[
            ["recent", tr("最近更新")],
            ["early", tr("最早更新")],
            ["name", tr("按名称")],
          ]}
        />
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
      {!connected && <ToolEmpty title={tr("等待本机连接，请检查连接状态")} />}
      <IssueView issue={error} />
      <IssueView issue={actionError} />
      {renamed && <p role="status">{tr("任务已重命名")}</p>}
      {deleteDone && <p role="status">{tr("对话已永久删除")}</p>}
      {forked && (
        <div className="agent-task-controls" role="status">
          <span>{tr("会话分支已创建")}</span>
          <button onClick={() => open(forked.cwd, forked.threadId, false)}>
            {tr("打开新分支")}
          </button>
        </div>
      )}
      {receipt && (
        <button disabled={writing || !connected} onClick={() => void execute()}>
          {tr("核对任务操作回执")}
        </button>
      )}
      {slow && !page && (
        <div
          className="task-skeleton"
          role="status"
          aria-label={tr("正在读取任务…")}
        >
          <i />
          <i />
          <i />
        </div>
      )}
      {connected && page && !ordered.length && (
        <ToolEmpty
          title={
            query || project || filter !== "all" || page.nextCursor
              ? tr("已加载的任务中没有符合条件的会话")
              : tr("暂无任务")
          }
          hint={page.nextCursor ? tr("筛选和计数基于已加载的任务") : undefined}
        >
          {(query || project || filter !== "all") && (
            <button
              onClick={() => {
                typeQuery("");
                search("");
                setProject("");
                setFilter("all");
                showDetails(false);
              }}
            >
              {tr("清除筛选")}
            </button>
          )}
          {page.nextCursor && (
            <button disabled={loading || !!error} onClick={more}>
              {tr("加载更多")}
            </button>
          )}
        </ToolEmpty>
      )}
      {!!ordered.length && selected && (
        <div className="agent-task-grid" data-detail={details}>
          <div className="agent-task-list">
            {[...groups].map(([key, items]) => (
              <section key={key}>
                <h3 title={groupedByPath ? key : undefined}>
                  {groupedByPath
                    ? displayPath(key, home)
                    : group === "status"
                      ? filterLabel(key as DisplayStatus)
                      : key}
                </h3>
                {items.map((row) => (
                  <button
                    key={row.id}
                    data-state={status(row)}
                    ref={(button) => {
                      if (button) buttons.current.set(row.id, button);
                      else buttons.current.delete(row.id);
                    }}
                    aria-pressed={selected.id === row.id}
                    onClick={() => chooseTask(row.id)}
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
                        chooseTask(next.id);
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
            <button
              className="task-back"
              onClick={() => {
                showDetails(false);
                requestAnimationFrame(() =>
                  buttons.current.get(selected.id)?.focus(),
                );
              }}
            >
              <ArrowLeft size={15} />
              {tr("返回列表")}
            </button>
            <div className="task-info" key={selected.id}>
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
            </div>
            {!activeEdit && (
              <div className="task-footer">
                <button className="solid" onClick={() => openTask(selected)}>
                  {tr("打开对话")}
                </button>
                <button
                  disabled={!available}
                  aria-label={tr("打开项目工作树")}
                  onClick={() => worktrees(selected.cwd)}
                >
                  {tr("工作树")}
                </button>
                {live?.turnId && target && state !== "failed" ? (
                  <button
                    disabled={!available}
                    onClick={() =>
                      void execute({
                        ...target,
                        op: "interrupt",
                        turnId: live.turnId!,
                      })
                    }
                  >
                    {tr("停止")}
                  </button>
                ) : (
                  !live &&
                  state !== "working" &&
                  state !== "needsYou" &&
                  target && (
                    <MoreActions key={selected.id} disabled={!editable}>
                      <button
                        disabled={!editable}
                        onClick={() =>
                          setEdit({
                            kind: "rename",
                            id: selected.id,
                            name: label(selected).slice(0, 256),
                          })
                        }
                      >
                        {tr("重命名")}
                      </button>
                      <button
                        disabled={!editable}
                        onClick={() =>
                          setEdit({
                            kind: "fork",
                            id: selected.id,
                            name: label(selected),
                          })
                        }
                      >
                        {tr("从末尾创建分支")}
                      </button>
                      <button
                        disabled={!editable}
                        onClick={() =>
                          void execute({ ...target, op: "archive" })
                        }
                      >
                        {tr("归档")}
                      </button>
                      {deleteAvailable && (
                        <button
                          className="destructive"
                          disabled={!editable}
                          onClick={() => {
                            setEdit(undefined);
                            setActionError("");
                            setRenamed(false);
                            setForked(undefined);
                            setDeleteDone(false);
                            setDeleteTarget(target.threadId);
                          }}
                        >
                          {tr("永久删除任务对话")}
                        </button>
                      )}
                    </MoreActions>
                  )
                )}
              </div>
            )}
            {activeEdit && target && (
              <form
                aria-label={tr(
                  activeEdit.kind === "rename" ? "重命名任务" : "创建会话分支",
                )}
                className="defaultsPanel agent-task-edit"
                onSubmit={(event) => {
                  event.preventDefault();
                  if (!editable) return;
                  if (activeEdit.kind === "rename") {
                    const text = activeEdit.name.trim();
                    if (text && text.length <= 256)
                      void execute({ ...target, op: "rename", text });
                  } else void execute({ ...target, op: "fork" });
                }}
              >
                {activeEdit.kind === "rename" ? (
                  <label>
                    {tr("任务新标题")}
                    <input
                      value={activeEdit.name}
                      maxLength={256}
                      autoFocus
                      disabled={!editable}
                      onChange={(event) =>
                        setEdit({
                          ...activeEdit,
                          name: event.currentTarget.value,
                        })
                      }
                    />
                  </label>
                ) : (
                  <p>{tr("从这个任务的最新对话创建独立分支，不发送消息")}</p>
                )}
                <div className="agent-task-controls">
                  <button
                    type="button"
                    disabled={writing || !!receipt}
                    onClick={() => setEdit(undefined)}
                  >
                    {tr("取消")}
                  </button>
                  <button
                    type="submit"
                    className="solid"
                    disabled={
                      !editable ||
                      (activeEdit.kind === "rename" && !activeEdit.name.trim())
                    }
                  >
                    {tr(
                      activeEdit.kind === "rename"
                        ? "确认重命名"
                        : "确认创建分支",
                    )}
                  </button>
                </div>
              </form>
            )}
          </section>
        </div>
      )}
      {!!ordered.length && page?.nextCursor && (
        <div className="agent-task-controls">
          <small>{tr("筛选和计数基于已加载的任务")}</small>
          <button disabled={loading || !connected || !!error} onClick={more}>
            {tr("加载更多")}
          </button>
        </div>
      )}
    </section>
  );
}
