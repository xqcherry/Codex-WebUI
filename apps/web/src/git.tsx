import { useEffect, useState } from "react";
import { ChevronRight, ChevronDown, RefreshCw } from "lucide-react";
import { post } from "./api";
import { Diff } from "./messages";
type Change = { path: string; status: string; group: string };
function Patch({ cwd, change }: { cwd: string; change: Change }) {
  const [open, toggle] = useState(false),
    [result, set] = useState<any>();
  useEffect(() => {
    if (!open) return;
    let live = true;
    post("git", { cwd, diff: { path: change.path, group: change.group } })
      .then((data) => {
        if (live) set(data);
      })
      .catch((e) => {
        if (live) set({ error: e.message });
      });
    return () => {
      live = false;
    };
  }, [open, cwd, change]);
  return (
    <section>
      <button
        className="thread"
        title={change.path}
        aria-expanded={open}
        onClick={() => toggle(!open)}
      >
        {open ? <ChevronDown /> : <ChevronRight />}
        <span>{change.path}</span>
        <small>{change.status}</small>
      </button>
      {open &&
        (!result ? (
          <small>读取中…</small>
        ) : (
          <>
            {result.text ? (
              <Diff text={result.text} />
            ) : (
              <small>
                {result.error ||
                  (result.binary ? "二进制文件" : "没有文本差异")}
              </small>
            )}
            {result.truncated && <small>内容已截断</small>}
          </>
        ))}
    </section>
  );
}
export function Git({ cwd }: { cwd: string }) {
  const [rev, reload] = useState(0),
    [state, set] = useState<{
      changes?: Change[];
      truncated?: boolean;
      error?: string;
    }>({});
  useEffect(() => {
    let live = true;
    set({});
    post("git", { cwd })
      .then((result) => {
        if (live) set(result);
      })
      .catch((e) => {
        if (live) set({ error: e.message });
      });
    return () => {
      live = false;
    };
  }, [cwd, rev]);
  return (
    <>
      <div className="bar">
        <small>当前工作区 · 包括本轮之前的修改</small>
        <button title="刷新 Git 状态" onClick={() => reload(rev + 1)}>
          <RefreshCw />
        </button>
      </div>
      {state.error ||
        (!state.changes
          ? "读取中…"
          : !state.changes.length
            ? "没有可显示的变更"
            : null)}
      {Object.entries({ work: "未暂存", index: "已暂存", new: "未跟踪" }).map(
        ([group, title]) => {
          const rows = state.changes?.filter((c) => c.group === group);
          return rows?.length ? (
            <div key={group}>
              <b>
                {title} · {rows.length}
              </b>
              {rows.map((c) => (
                <Patch key={c.path} change={c} cwd={cwd} />
              ))}
            </div>
          ) : null;
        },
      )}
      {state.truncated && <small>变更列表已截断</small>}
    </>
  );
}
