import { useEffect, useState } from "react";
import { Folder, FolderCheck, RefreshCw } from "lucide-react";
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

function DirectoryPicker({ choose }: { choose: (path: string) => void }) {
  const [parts, navigate] = useState<string[]>([]);
  const [query, filter] = useState("");
  const [retry, reload] = useState(0);
  const [result, setResult] = useState<{
    path: string;
    selectable: boolean;
    names: string[];
  }>();
  const [error, warn] = useState("");
  useEffect(() => {
    const controller = new AbortController();
    post("project-directories", { parts }, controller.signal).then(
      (data) => {
        if (!controller.signal.aborted) setResult(data);
      },
      (e) => {
        if (!controller.signal.aborted) warn(e.message);
      },
    );
    return () => controller.abort();
  }, [parts, retry]);
  function move(next: string[]) {
    setResult(undefined);
    warn("");
    filter("");
    navigate(next);
  }
  const visible = result?.names.filter((name) =>
    name.toLowerCase().includes(query.trim().toLowerCase()),
  );
  return (
    <section className="directory-picker" aria-label="浏览文件夹">
      <nav className="directory-crumbs" aria-label="当前位置">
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
      <input
        aria-label="筛选当前目录"
        type="search"
        placeholder="筛选当前目录"
        value={query}
        onChange={(e) => filter(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === "Enter") e.preventDefault();
        }}
      />
      {parts.length > 0 && (
        <button type="button" onClick={() => move(parts.slice(0, -1))}>
          返回上一级
        </button>
      )}
      {error ? (
        <>
          <p role="alert">{error}</p>
          <button
            type="button"
            onClick={() => {
              warn("");
              reload(retry + 1);
            }}
          >
            重试
          </button>
        </>
      ) : !result ? (
        <p role="status">正在读取文件夹…</p>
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
            <p>没有匹配的子文件夹</p>
          )}
        </div>
      )}
      <button
        type="button"
        disabled={!result?.selectable}
        onClick={() => result && choose(result.path)}
      >
        选择此文件夹
      </button>
    </section>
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
  const [path, set] = useState(initial),
    [proposal, check] = useState<{ cwd: string; key: string }>(),
    [busy, wait] = useState(false),
    [error, warn] = useState("");
  async function submit() {
    if (busy) return;
    wait(true);
    warn("");
    try {
      if (!proposal) {
        const cwd = home && path.startsWith("~/") ? home + path.slice(1) : path;
        check(await post("resolve", { cwd }));
      } else
        finish(proposal.cwd, await post("project", { ...proposal, op: "add" }));
    } catch (e) {
      warn((e as Error).message);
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
      {!proposal && !initial && (
        <DirectoryPicker
          choose={(cwd) => {
            check(undefined);
            set(cwd);
          }}
        />
      )}
      {!proposal && (
        <details>
          <summary>手动输入路径</summary>
          <label>
            本机目录
            <input
              value={path}
              disabled={busy}
              placeholder="例如 ~/rep/project"
              onChange={(e) => {
                check(undefined);
                set(e.target.value);
              }}
            />
          </label>
        </details>
      )}
      {!proposal && path && <p>已选目录：{displayPath(path, home)}</p>}
      {proposal ? (
        <>
          <div>
            <FolderCheck />
            {displayPath(proposal.cwd, home)}
          </div>
          <p>
            允许浏览此目录的文件、查看 Git 变更，并在这里运行 Codex
            任务。任务仍受 CLI 沙箱与审批策略约束。
          </p>
        </>
      ) : (
        <p>先检查真实路径，再确认授权。只查看历史不需要添加项目。</p>
      )}
      {error && <p role="alert">{error}</p>}
      <button className="solid" disabled={busy || !path}>
        {busy ? "处理中…" : proposal ? "确认并添加" : "检查目录"}
      </button>
    </form>
  );
}
export function Quota() {
  const [limits, show] = useState<any[]>([]),
    [loading, wait] = useState(false),
    [error, warn] = useState("");
  async function load() {
    wait(true);
    warn("");
    try {
      const r = await post("limits");
      show([r.primary, r.secondary].filter(Boolean));
    } catch {
      warn("额度暂不可用，请检查 CLI 登录和网络。历史记录仍可查看。");
    } finally {
      wait(false);
    }
  }
  useEffect(() => {
    void load();
  }, []);
  return (
    <div className="quota">
      {limits.map((v, n) => {
        const minutes = v.windowDurationMins;
        const duration = !minutes
          ? "当前周期"
          : minutes % 1440 === 0
            ? minutes / 1440 + " 天"
            : minutes % 60 === 0
              ? minutes / 60 + " 小时"
              : minutes + " 分钟";
        return (
          <section key={n}>
            <footer>
              {duration}
              <b>剩余 {Math.max(0, 100 - v.usedPercent)}%</b>
            </footer>
            <progress
              aria-label={duration + "剩余额度"}
              max={100}
              value={100 - v.usedPercent}
            />
            {v.resetsAt && (
              <small>
                {new Date(v.resetsAt * 1000).toLocaleString("zh-CN")} 重置
              </small>
            )}
          </section>
        );
      })}
      <p role="status">
        {loading
          ? "正在查询额度…"
          : error || (!limits.length ? "当前账号未提供额度窗口。" : "")}
      </p>
      <button disabled={loading} onClick={load}>
        <RefreshCw />
        刷新额度
      </button>
    </div>
  );
}
