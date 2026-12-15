import { useEffect, useState } from "react";
import { FolderCheck, RefreshCw } from "lucide-react";
import { post } from "./api";
export type Project = {
  worktreeOf?: string;
  cwd: string;
  pinned: boolean;
  available: boolean;
};
export function AddProject({
  initial,
  finish,
}: {
  initial: string;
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
      if (!proposal) check(await post("resolve", { cwd: path }));
      else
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
      <label>
        本机目录
        <input
          required
          autoFocus
          value={path}
          disabled={busy}
          placeholder="输入项目的绝对路径"
          onChange={(e) => {
            check(undefined);
            set(e.target.value);
          }}
        />
      </label>
      {proposal ? (
        <>
          <div>
            <FolderCheck />
            {proposal.cwd}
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
