import { normalizeIssue, type AppIssue } from "./issue";
import { needsCheck } from "./config-recovery";
import { IssueView, useIssue } from "./issue-view";
import { usePanels, usePanelData, useSlow } from "./panel-cache";
import { ToolEmpty, ToolSearch } from "./tool-panel";
import { ArrowLeft, GitBranch, MoreHorizontal, Plus } from "lucide-react";
import { useLocale } from "./i18n";
import { ChoiceMenu } from "./select";
import { Presets, initialize } from "./environments";
import { useState, useEffect, useRef } from "react";
import { post } from "./api";
import type { Project } from "./dialogs";

type Tree = {
  path: string;
  branch?: string;
  head?: string;
  dirty?: boolean;
  locked: boolean;
  registered: boolean;
  managed: boolean;
  reason?: string;
};
type Inventory = {
  main: string;
  trees: Tree[];
  refs: { name: string; ref: string; id: string }[];
};
type Plan = { path: string; head: string; expected: string; remove: boolean };
export function Worktrees({
  cwd,
  threads,
  finish,
  register,
  unsaved,
}: {
  cwd: string;
  threads: { cwd: string; id: string; title: string }[];
  finish: (
    path: string,
    id?: string,
    rows?: Project[],
    terminal?: boolean,
    error?: AppIssue,
  ) => void;
  register: (path: string) => void;
  unsaved: (path: string) => boolean;
}) {
  const { t: tr } = useLocale();
  const cache = usePanels();
  const resource = cache.resource<Inventory>("worktrees", { cwd });
  const [data, set] = usePanelData(resource.peek),
    [error, warn] = useIssue(cwd),
    [readError, readFail, recovered] = useIssue(cwd),
    [source, base] = useState(""),
    [branch, name] = useState(""),
    [command, init] = useState(""),
    [busy, wait] = useState(false),
    [plan, preview] = useState<Plan>(),
    [revision, refresh] = useState(0);
  const [query, search] = useState("");
  const [loading, read] = useState(true);
  const [creating, create] = useState(false);
  const [advanced, setAdvanced] = useState(false);
  const [actions, setActions] = useState("");
  const alive = useRef(false);
  const slow = useSlow(!data && !error && !readError);
  useEffect(() => {
    const ctrl = new AbortController();
    alive.current = true;
    read(true);
    resource
      .read(ctrl.signal, readFail)
      .then((result: Inventory) => {
        if (ctrl.signal.aborted) return;
        set(result);
        readFail();
        read(false);
        const current = result.trees.find((t) => t.path === cwd)?.branch;
        base(
          (old) =>
            old ||
            result.refs.find((r) => r.ref === "refs/heads/" + current)?.ref ||
            result.refs[0]?.ref ||
            "",
        );
      })
      .catch((e) => {
        if (!ctrl.signal.aborted) {
          read(false);
          readFail(e);
        }
      });
    return () => {
      alive.current = false;
      ctrl.abort();
    };
  }, [cache, cwd, revision, recovered]);
  function reason(t: Tree) {
    return (
      t.reason ||
      (t.locked
        ? "已锁定"
        : unsaved(t.path)
          ? "有未保存的编辑或草稿"
          : t.dirty === undefined
            ? "状态未知"
            : t.dirty
              ? "含改动或忽略文件"
              : "")
    );
  }
  async function submit(path?: string) {
    if (busy || loading || readError) return;
    wait(true);
    warn("");
    try {
      const request = path
        ? { op: "remove", path }
        : { op: "create", branch, source };
      const result = await post("worktree", {
        cwd,
        ...request,
        expected: plan?.expected,
      });
      if (plan) cache.invalidate("worktrees");
      if (!alive.current) return;
      if (!plan) {
        preview({ ...result, remove: !!path });
        return;
      }
      let message: AppIssue | undefined;
      if (!path && command.trim()) {
        try {
          await initialize(result.path, command);
        } catch (e) {
          // Creation has a receipt. Only the subsequent terminal action failed.
          message = normalizeIssue(e);
        }
      }
      if (alive.current)
        finish(
          result.path,
          "",
          result.rows,
          !!message || (!path && !!command.trim()),
          message,
        );
    } catch (e) {
      const issue = normalizeIssue(e);
      warn(issue);
      preview(undefined);
      if (issue && needsCheck(issue)) {
        cache.invalidate("worktrees");
        refresh((n) => n + 1);
      }
    } finally {
      wait(false);
    }
  }
  const target = plan?.remove
    ? data?.trees.find((t) => t.path === plan.path)
    : undefined;
  function treeRow(t: Tree) {
    const related = threads.filter((item) => item.cwd === t.path);
    const blocked = reason(t);
    return (
      <article key={t.path} data-current={t.path === cwd}>
        <div className="tree-line">
          <GitBranch size={16} aria-hidden />
          <strong>
            {t.path === data?.main ? "Local" : "Worktree"} ·{" "}
            {t.branch || t.head?.slice(0, 10)}
          </strong>
          <small data-blocked={!!blocked}>
            {!t.registered ? tr("尚未添加项目") : tr(blocked || "干净")}
          </small>
        </div>
        <code title={t.path}>{t.path}</code>
        <div className="tree-actions">
          <button
            disabled={busy}
            onClick={() => (t.registered ? finish(t.path) : register(t.path))}
          >
            {t.registered ? tr("进入") : tr("添加项目")}
          </button>
          {t.managed && (
            <button
              aria-label={tr("更多操作")}
              aria-expanded={actions === t.path}
              disabled={busy}
              onClick={() => setActions(actions === t.path ? "" : t.path)}
            >
              <MoreHorizontal size={17} />
            </button>
          )}
        </div>
        {t.managed && actions === t.path && (
          <div className="tree-remove">
            <button
              disabled={busy || loading || !!readError || !!blocked}
              title={tr(blocked || "移除工作树")}
              onClick={() => submit(t.path)}
            >
              {tr("移除工作树")}
            </button>
          </div>
        )}
        {t.registered && related.length > 0 && (
          <details>
            <summary>
              {tr("关联会话")} · {related.length}
            </summary>
            {related.map((item) => (
              <button
                key={item.id}
                disabled={busy}
                onClick={() => finish(t.path, item.id)}
              >
                {item.title}
              </button>
            ))}
          </details>
        )}
      </article>
    );
  }
  const visible =
    data?.trees.filter((t) =>
      [t.path, t.branch, t.head].some((v) =>
        v?.toLowerCase().includes(query.trim().toLowerCase()),
      ),
    ) ?? [];
  const current = visible.find((t) => t.path === cwd);
  const others = visible.filter((t) => t.path !== cwd);
  return (
    <section className="trees" aria-busy={busy}>
      <IssueView issue={error ?? readError} />
      {plan ? (
        <div className="tree-confirm">
          <b>
            {plan.remove
              ? tr("移除目录，保留分支和会话记录")
              : tr("创建独立工作树")}
          </b>
          <code>{plan.path}</code>
          <span>
            {target?.branch ?? source + " → " + branch} · {plan.head}
          </span>
          {!plan.remove && command.trim() && (
            <>
              <strong>{tr("创建后在新终端执行")}</strong>
              <pre>{command}</pre>
            </>
          )}
          {target && reason(target) && <p>{tr(reason(target) || "")}</p>}
          <button
            className="solid"
            disabled={busy || (plan.remove && (!target || !!reason(target)))}
            onClick={() => submit(plan.remove ? plan.path : undefined)}
          >
            {plan.remove
              ? tr("确认移除")
              : command.trim()
                ? tr("确认创建并执行")
                : tr("确认创建")}
          </button>
          <button disabled={busy} onClick={() => preview(undefined)}>
            {tr("返回")}
          </button>
        </div>
      ) : creating && data ? (
        <div className="tree-form">
          <button
            disabled={busy}
            onClick={() => {
              create(false);
              init("");
              name("");
              setAdvanced(false);
              warn("");
            }}
          >
            <ArrowLeft size={15} />
            {tr("返回列表")}
          </button>
          <b>{tr("新建工作树")}</b>
          <div className="choice-field">
            {tr("基线分支")}{" "}
            <ChoiceMenu
              label={tr("基线分支")}
              value={source}
              change={base}
              disabled={busy}
              choices={data.refs.map((r) => [
                r.ref,
                r.ref.replace(/^refs\/heads\//, "") + " · " + r.id.slice(0, 10),
              ])}
            />
          </div>
          <label>
            {tr("新分支名")}{" "}
            <input
              disabled={busy}
              value={branch}
              maxLength={180}
              onChange={(e) => name(e.target.value)}
            />
          </label>
          <details
            open={advanced}
            onToggle={(e) => setAdvanced(e.currentTarget.open)}
          >
            <summary>{tr("高级选项")}</summary>
            <Presets cwd={cwd} choose={init} />
            <label>
              {tr("初始化命令（可选，仅本次）")}{" "}
              <input
                disabled={busy}
                value={command}
                maxLength={4000}
                onChange={(e) => init(e.target.value)}
              />
            </label>
          </details>
          <button
            className="solid"
            disabled={
              busy || !branch || !source || /[\x00-\x1f\x7f]/.test(command)
            }
            onClick={() => submit()}
          >
            {tr("预览创建")}
          </button>
        </div>
      ) : (
        <>
          <div className="tree-toolbar">
            <ToolSearch
              placeholder={tr("搜索工作树或分支")}
              aria-label={tr("搜索工作树或分支")}
              value={query}
              change={search}
            />
            <button
              disabled={busy || loading || !!readError || !data?.refs.length}
              className="solid"
              onClick={() => {
                create(true);
                setActions("");
                warn("");
              }}
            >
              <Plus size={16} />
              {tr("新建工作树")}
            </button>
          </div>
          <div className="tree-list tool-body" aria-busy={loading}>
            {data && !visible.length && (
              <ToolEmpty title={tr("没有匹配的工作树")}>
                <button onClick={() => search("")}>{tr("清空搜索")}</button>
              </ToolEmpty>
            )}
            {slow && <span role="status">{tr("正在读取工作树…")}</span>}
            {data && !data.refs.length && <p>{tr("首次提交后可创建工作树")}</p>}
            {current && (
              <>
                <h3>{tr("当前工作树")}</h3>
                {treeRow(current)}
              </>
            )}
            {!!others.length && (
              <>
                <h3>
                  {tr("其他工作树")} · {others.length}
                </h3>
                {others.map(treeRow)}
              </>
            )}
          </div>
        </>
      )}
    </section>
  );
}
