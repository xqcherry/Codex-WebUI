import { Workflow } from "./workflow";
import { BranchPanel } from "./branches";
import { RemoteSync } from "./remote";
import { useEffect, useState } from "react";
import { ChevronRight, ChevronDown, RefreshCw } from "lucide-react";
import { post } from "./api";
import { PathActions, type Reference } from "./files";
import { Commit } from "./commit";
import { Diff } from "./messages";
type Change = { path: string; status: string; group: string };
function Patch({
  cwd,
  change,
  refresh,
  insert,
}: {
  cwd: string;
  change: Change;
  refresh: () => void;
  insert?: Reference;
}) {
  const [busy, wait] = useState(false),
    [error, report] = useState("");
  const verb = change.group === "index" ? "取消暂存" : "暂存";
  async function apply(hunk?: number) {
    if (!result?.expected || busy) return;
    wait(true);
    report("");
    try {
      await post("git/stage", {
        cwd,
        diff: { path: change.path, group: change.group },
        expected: result.expected,
        hunk,
      });
      refresh();
    } catch (e) {
      report((e as Error).message);
    } finally {
      wait(false);
    }
  }
  const [open, toggle] = useState(false),
    [result, set] = useState<any>();
  useEffect(() => {
    if (!open) return;
    const ctrl = new AbortController();
    set(undefined);
    post(
      "git",
      { cwd, diff: { path: change.path, group: change.group } },
      ctrl.signal,
    )
      .then((data) => {
        if (!ctrl.signal.aborted) set(data);
      })
      .catch((e) => {
        if (!ctrl.signal.aborted) set({ error: e.message });
      });
    return () => {
      ctrl.abort();
    };
  }, [open, cwd, change]);
  return (
    <section data-git-group={change.group}>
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
            <PathActions path={change.path} insert={insert} />
            {result.expected && (
              <button disabled={busy} onClick={() => apply()}>
                {verb}整个文件
              </button>
            )}
            {error && (
              <p role="alert">
                {error}
                <button onClick={refresh}>重新读取</button>
              </p>
            )}
            {result.text ? (
              <Diff
                text={result.text}
                hunkAction={
                  result.hunkCount ? { label: verb, busy, apply } : undefined
                }
              />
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
export function Git({ cwd, insert }: { cwd: string; insert?: Reference }) {
  const [last, record] = useState("");
  const [query, search] = useState("");
  const [rev, reload] = useState(0),
    [state, set] = useState<{
      changes?: Change[];
      repo?: {
        head?: string;
        branch?: string;
        upstream?: string;
        ahead?: number;
        behind?: number;
      };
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
      {state.repo && (
        <div className="git-summary">
          <strong title={cwd}>
            {cwd.split("/").at(-1)} · {state.repo.branch || "分离 HEAD"}
          </strong>
          <small>{state.repo.head?.slice(0, 10) ?? "尚无提交"}</small>
          <div>
            {state.repo.upstream ? "跟踪 " + state.repo.upstream : "未跟踪上游"}
            {state.repo.ahead !== undefined
              ? " · 领先 " + state.repo.ahead + " · 落后 " + state.repo.behind
              : state.repo.upstream
                ? " · 上游不可用"
                : ""}
          </div>
        </div>
      )}
      <RemoteSync cwd={cwd} refresh={() => reload((n) => n + 1)} />
      <BranchPanel cwd={cwd} refresh={() => reload((n) => n + 1)} />
      <Workflow cwd={cwd} refresh={() => reload((n) => n + 1)} />
      {last && <p role="status">已提交 {last.slice(0, 10)}</p>}
      {state.changes?.some((c) => c.group === "index") && (
        <Commit
          cwd={cwd}
          refresh={(oid) => {
            record(oid);
            reload((n) => n + 1);
          }}
        />
      )}
      {!!state.changes?.length && (
        <input
          type="search"
          aria-label="筛选变更文件"
          placeholder="按路径筛选变更"
          value={query}
          onChange={(e) => search(e.target.value)}
        />
      )}
      {state.changes?.length &&
      !state.changes.some((c) =>
        c.path.toLowerCase().includes(query.toLowerCase()),
      ) ? (
        <small>没有匹配路径</small>
      ) : null}
      {state.error ||
        (!state.changes
          ? "读取中…"
          : !state.changes.length
            ? "没有可显示的变更"
            : null)}
      {Object.entries({
        conflict: "冲突",
        work: "未暂存",
        index: "已暂存",
        new: "未跟踪",
      }).map(([group, title]) => {
        const rows = state.changes?.filter(
          (c) =>
            c.group === group &&
            c.path.toLowerCase().includes(query.toLowerCase()),
        );
        return rows?.length ? (
          <div key={group}>
            <b>
              {title} · {rows.length}
            </b>
            {rows.map((c) =>
              c.group === "conflict" ? (
                <p key={c.path}>{c.path} · 请在「储藏、合并与恢复」处理冲突</p>
              ) : (
                <Patch
                  refresh={() => reload((n) => n + 1)}
                  key={c.path}
                  change={c}
                  cwd={cwd}
                  insert={insert}
                />
              ),
            )}
          </div>
        ) : null;
      })}
      {state.truncated && <small>变更列表已截断</small>}
    </>
  );
}
