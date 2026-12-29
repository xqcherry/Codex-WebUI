import { IssueView, useIssue, useResource } from "./issue-view";
import { useLocale } from "./i18n";
import { useEffect, useState, useRef } from "react";
import { Folder, FolderCheck, FolderPlus } from "lucide-react";
import { post } from "./api";
export type Project = {
  worktreeOf?: string;
  cwd: string;
  pinned: boolean;
  available: boolean;
};
export function displayPath(path: string, home?: string) {
  if (!home || home === "/") return path;
  if (path === home) return "~/";
  return path.startsWith(home + "/") ? "~" + path.slice(home.length) : path;
}

export function DirectoryPicker({
  choose,
  onPath,
}: {
  choose?: (path: string) => void;
  onPath?: (path: string) => void;
}) {
  const { t: tr } = useLocale();
  const crumbs = useRef<HTMLElement>(null);
  const [name, edit] = useState<string>();
  const [creating, lock] = useState(false);
  const [creationError, report] = useIssue();
  const [parts, navigate] = useState<string[]>([]);
  const [query, filter] = useState("");
  const [result, setResult] = useState<{
    path: string;
    selectable: boolean;
    names: string[];
  }>();
  const [error, warn, recovered] = useIssue(JSON.stringify(parts));
  useEffect(() => {
    const controller = new AbortController();
    post("project-directories", { parts }, controller.signal, warn).then(
      (data) => {
        if (controller.signal.aborted) return;
        setResult(data);
        onPath?.(data.selectable ? data.path : "");
      },
      (e) => {
        if (!controller.signal.aborted) warn(e);
      },
    );
    return () => controller.abort();
  }, [parts, recovered, onPath]);
  useEffect(() => {
    if (crumbs.current) crumbs.current.scrollLeft = crumbs.current.scrollWidth;
  }, [parts]);
  async function create() {
    if (!name?.trim() || creating) return;
    lock(true);
    report("");
    try {
      const data = await post("project-directories/create", { parts, name });
      move(data.parts);
    } catch (e) {
      report(e);
    } finally {
      lock(false);
    }
  }
  function move(next: string[]) {
    edit(undefined);
    report("");
    onPath?.("");
    setResult(undefined);
    warn("");
    filter("");
    navigate(next);
  }
  const visible = result?.names.filter((name) =>
    name.toLowerCase().includes(query.trim().toLowerCase()),
  );
  return (
    <fieldset
      disabled={creating}
      role="region"
      className="directory-picker"
      aria-label={tr("浏览文件夹")}
    >
      <div className="directory-tools">
        <nav
          ref={crumbs}
          className="directory-crumbs"
          aria-label={tr("当前位置")}
        >
          <button type="button" onClick={() => move([])}>
            ~/
          </button>
          {parts.map((part, i) => (
            <button
              type="button"
              key={i}
              onClick={() => move(parts.slice(0, i + 1))}
            >
              {part}/
            </button>
          ))}
        </nav>
        {onPath && (
          <button
            type="button"
            disabled={!result || parts.length >= 64 || name !== undefined}
            onClick={() => {
              edit("");
              report("");
              onPath("");
            }}
          >
            <FolderPlus />
            {tr("新建文件夹")}
          </button>
        )}
      </div>
      {name !== undefined && (
        <>
          <div className="directory-tools">
            <input
              autoFocus
              aria-label={tr("文件夹名称")}
              placeholder={tr("文件夹名称")}
              value={name}
              disabled={creating}
              maxLength={255}
              onChange={(e) => {
                edit(e.target.value);
                report("");
              }}
              onKeyDown={(e) => {
                if (e.nativeEvent.isComposing) return;
                if (e.key === "Enter") {
                  e.preventDefault();
                  void create();
                }
                if (e.key === "Escape") {
                  e.stopPropagation();
                  e.preventDefault();
                  edit(undefined);
                  onPath?.(result?.selectable ? result.path : "");
                }
              }}
            />
            <button
              type="button"
              disabled={creating}
              onClick={() => {
                edit(undefined);
                onPath?.(result?.selectable ? result.path : "");
              }}
            >
              {tr("取消")}
            </button>
            <button
              type="button"
              disabled={creating || !name.trim()}
              onClick={create}
            >
              {tr("创建")}
            </button>
          </div>
          <IssueView issue={creationError} />
        </>
      )}
      <input
        aria-label={tr("筛选当前目录")}
        type="search"
        placeholder={tr("筛选当前目录")}
        value={query}
        onChange={(e) => filter(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === "Enter") e.preventDefault();
        }}
      />
      {parts.length > 0 && (
        <button type="button" onClick={() => move(parts.slice(0, -1))}>
          {tr("返回上一级")}
        </button>
      )}
      {error ? (
        <IssueView issue={error} />
      ) : !result ? (
        <p role="status">{tr("正在加载…")}</p>
      ) : (
        <div className="directory-entries">
          {visible?.length ? (
            visible.map((name) => (
              <button
                key={name}
                type="button"
                onClick={() => move([...parts, name])}
              >
                <Folder aria-hidden="true" /> {name}
              </button>
            ))
          ) : (
            <p>{tr("未找到文件夹")}</p>
          )}
        </div>
      )}
      {choose && (
        <button
          type="button"
          disabled={!result?.selectable}
          onClick={() => result && choose(result.path)}
        >
          {tr("选择此文件夹")}
        </button>
      )}
    </fieldset>
  );
}

export function AddProject({
  initial,
  home,
  finish,
}: {
  initial: string;
  home?: string;
  finish: (cwd: string, projects: Project[]) => void;
}) {
  const { t: tr } = useLocale();
  const [manual, typePath] = useState<string | undefined>(initial || undefined);
  const [selected, set] = useState(""),
    [proposal, check] = useState<{ cwd: string; key: string }>(),
    [busy, wait] = useState(false),
    [error, warn] = useIssue();
  const path = manual ?? selected;
  async function submit() {
    if (busy || !path) return;
    wait(true);
    warn("");
    try {
      if (!proposal) {
        const cwd = home && path.startsWith("~/") ? home + path.slice(1) : path;
        check(await post("resolve", { cwd }));
      } else
        finish(proposal.cwd, await post("project", { ...proposal, op: "add" }));
    } catch (e) {
      warn(e);
      check(undefined);
    } finally {
      wait(false);
    }
  }
  return (
    <form
      className="projectForm"
      onSubmit={(e) => {
        e.preventDefault();
        void submit();
      }}
    >
      {!proposal && !initial && manual === undefined && (
        <DirectoryPicker onPath={set} />
      )}
      {!proposal && (
        <details
          open={!!initial || undefined}
          onToggle={(e) => {
            if (!e.currentTarget.open && !initial) typePath(undefined);
          }}
        >
          <summary>{tr("手动输入路径")}</summary>
          <label>
            {tr("本机目录")}{" "}
            <input
              value={path}
              disabled={busy}
              placeholder={tr("例如 ~/rep/project")}
              onChange={(e) => typePath(e.target.value)}
            />
          </label>
        </details>
      )}
      {proposal && (
        <>
          <div>
            <FolderCheck />
            {displayPath(proposal.cwd, home)}
          </div>
          <p>
            {tr(
              "允许浏览此目录的文件、查看 Git 变更，并在这里运行 Codex 任务，任务仍受 CLI 沙箱与审批策略约束",
            )}
          </p>
        </>
      )}
      <IssueView issue={error} />
      <button className="solid" disabled={busy || !path}>
        {busy
          ? tr("处理中…")
          : proposal
            ? tr("确认并添加")
            : tr("选择此文件夹")}
      </button>
    </form>
  );
}
type Limit = {
  windowDurationMins?: number;
  usedPercent: number;
  resetsAt?: number;
};

export function useQuota(enabled: boolean) {
  const { data, pending, issue } = useResource<Limit[]>(
    "limits",
    async (signal, report) => {
      const r = await post("limits", {}, signal, report);
      return [r.primary, r.secondary].filter((v) =>
        Number.isFinite(v?.usedPercent),
      );
    },
    0,
    { enabled },
  );
  return { limits: data ?? [], loading: enabled && pending, error: issue };
}

export function Quota() {
  const state = useQuota(true);
  return <QuotaView {...state} />;
}

export function QuotaView({
  limits,
  loading,
  error,
}: ReturnType<typeof useQuota>) {
  const { t: tr, locale } = useLocale();
  return (
    <div className="quota">
      {limits.map((v, n) => {
        const minutes = v.windowDurationMins;
        const duration = !minutes
          ? tr("当前周期")
          : minutes % 1440 === 0
            ? minutes / 1440 + tr(" 天")
            : minutes % 60 === 0
              ? minutes / 60 + tr(" 小时")
              : minutes + tr(" 分钟");
        return (
          <section key={n}>
            <footer>
              {duration}
              <b>
                {tr("剩余")} {Math.max(0, 100 - v.usedPercent)}%
              </b>
            </footer>
            <progress
              aria-label={duration + " " + tr("剩余额度")}
              max={100}
              value={100 - v.usedPercent}
            />
            {v.resetsAt && (
              <small>
                {new Date(v.resetsAt * 1000).toLocaleString(locale)}{" "}
                {tr("重置")}
              </small>
            )}
          </section>
        );
      })}
      <IssueView issue={error} />
      {!error && (loading || !limits.length) && (
        <p role="status">
          {loading ? tr("正在查询额度…") : tr("当前账号未提供额度窗口")}
        </p>
      )}
    </div>
  );
}
