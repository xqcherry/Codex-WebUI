import { useEffect, useState } from "react";
import { GitBranch, History, RefreshCw } from "lucide-react";
import { ChoiceMenu } from "./select";
import { Diff } from "./code";
import { post } from "./api";

type Ref = { ref: string; name: string; remote: boolean; id: string };
type Refs = {
  refs: Ref[];
  head?: string;
  branch?: string;
  expected: string;
  dirty: boolean;
};
type Commit = {
  id: string;
  parents: string[];
  author: string;
  date: string;
  subject: string;
};

function Comparison({
  cwd,
  base,
  tip,
}: {
  cwd: string;
  base?: string;
  tip: string;
}) {
  const [list, set] = useState<{
    files: { path: string; status: string }[];
    hidden: boolean;
    description?: string;
  }>();
  const [error, fail] = useState(""),
    [path, choose] = useState(""),
    [patch, show] = useState<{ text: string; truncated: boolean }>();
  useEffect(() => {
    const ctrl = new AbortController(),
      { signal } = ctrl;
    fail("");
    show(undefined);
    post("git/compare", { cwd, base, tip, path: path || undefined }, signal)
      .then((result) => {
        if (!signal.aborted) {
          if (path) show(result);
          else set(result);
        }
      })
      .catch((e) => {
        if (!signal.aborted) fail(e.message);
      });
    return () => ctrl.abort();
  }, [cwd, base, tip, path]);
  return (
    <section className="git-comparison">
      {list?.description && <pre>{list.description}</pre>}
      {list?.hidden && <small>受保护路径已省略</small>}
      {list?.files.length === 0 && <small>没有可显示的文件差异</small>}
      {list?.files.map((f) => (
        <div key={f.path}>
          <button
            aria-expanded={path === f.path}
            onClick={() => {
              show(undefined);
              choose(path === f.path ? "" : f.path);
            }}
          >
            {f.status} · {f.path}
          </button>
          {path === f.path && patch && (
            <>
              {patch.text ? (
                <Diff text={patch.text} />
              ) : (
                <small>没有文本差异</small>
              )}
              {patch.truncated && <small>差异已截断</small>}
            </>
          )}
        </div>
      ))}
      {error ? (
        <p role="alert">{error}</p>
      ) : (
        (!list || (path && !patch)) && <small>正在读取差异…</small>
      )}
    </section>
  );
}

function Log({ cwd, tip }: { cwd: string; tip: string }) {
  const [rows, set] = useState<Commit[]>([]),
    [skip, page] = useState(0),
    [more, next] = useState(false);
  const [error, fail] = useState(""),
    [detail, pick] = useState("");
  useEffect(() => {
    const ctrl = new AbortController(),
      { signal } = ctrl;
    post("git/history", { cwd, tip, skip }, signal)
      .then((data) => {
        if (!signal.aborted) {
          set((old) => [...old.slice(0, skip), ...data.commits]);
          next(data.more);
        }
      })
      .catch((e) => {
        if (!signal.aborted) fail(e.message);
      });
    return () => ctrl.abort();
  }, [cwd, tip, skip]);
  return (
    <div className="git-log">
      {rows.map((row) => (
        <div key={row.id}>
          <button
            aria-expanded={detail === row.id}
            onClick={() => pick(detail === row.id ? "" : row.id)}
          >
            <span>{row.subject}</span>
            <small>
              {row.id.slice(0, 9)} · {row.author} ·{" "}
              {new Date(row.date).toLocaleDateString()}
            </small>
          </button>
          {detail === row.id && (
            <>
              <code>{row.id}</code>
              <Comparison cwd={cwd} tip={row.id} />
            </>
          )}
        </div>
      ))}
      {more && <button onClick={() => page(rows.length)}>更早的提交</button>}
      {error ? (
        <p role="alert">{error}</p>
      ) : (
        !rows.length && <small>正在读取历史…</small>
      )}
    </div>
  );
}

const labels = {
  create: "新建分支",
  rename: "重命名分支",
  switch: "切换分支",
  delete: "删除分支",
};
type Op = keyof typeof labels;
export function BranchPanel({
  cwd,
  refresh,
}: {
  cwd: string;
  refresh: () => void;
}) {
  const [open, toggle] = useState(false),
    [refs, set] = useState<Refs>(),
    [selected, choose] = useState("");
  const [op, select] = useState<Op>(),
    [tab, view] = useState<"history" | "compare">();
  const [dest, name] = useState(""),
    [error, fail] = useState(""),
    [busy, wait] = useState(false),
    [result, report] = useState("");
  const target = refs?.refs.find((r) => r.ref === selected);
  function reset() {
    select(undefined);
    view(undefined);
    fail("");
    report("");
    name("");
  }
  async function load() {
    reset();
    wait(true);
    try {
      const state: Refs = await post("git/branches", { cwd });
      set(state);
      choose(
        state.refs.find((r) => !r.remote && r.name === state.branch)?.ref ??
          state.refs[0]?.ref ??
          "",
      );
    } catch (e) {
      fail((e as Error).message);
      set(undefined);
    } finally {
      wait(false);
    }
  }
  async function apply() {
    if (!target || !op || busy) return;
    wait(true);
    fail("");
    try {
      const state: Refs = await post("git/branch", {
        cwd,
        expected: refs?.expected,
        source: target.ref,
        op,
        destination: op === "create" || op === "rename" ? dest : undefined,
      });
      set(state);
      choose(
        "refs/heads/" +
          (op === "rename" || op === "create" ? dest : state.branch),
      );
      reset();
      report(labels[op] + "完成 · " + (dest || target.name));
      refresh();
    } catch (e) {
      fail((e as Error).message);
    } finally {
      wait(false);
    }
  }
  return (
    <section className="git-actions branch-panel">
      <div className="git-buttons">
        <button
          aria-expanded={open}
          disabled={busy}
          onClick={() => {
            toggle(!open);
            if (!open) void load();
          }}
        >
          <GitBranch />
          分支与历史
        </button>
        {open && (
          <button title="刷新分支" onClick={load} disabled={busy}>
            <RefreshCw />
          </button>
        )}
      </div>
      {open && (
        <>
          {refs && target ? (
            <fieldset disabled={busy}>
              <ChoiceMenu
                label="查看分支"
                value={selected}
                choices={refs.refs.map((r) => [
                  r.ref,
                  (r.remote ? "远端 · " : "") + r.name,
                ])}
                change={(v) => {
                  reset();
                  choose(v);
                }}
              />
              <small>{target.id.slice(0, 10)}</small>
              <div className="git-buttons">
                <button
                  aria-pressed={tab === "history"}
                  onClick={() => {
                    reset();
                    view("history");
                  }}
                >
                  <History />
                  提交历史
                </button>
                {refs.head && refs.head !== target.id && (
                  <button
                    aria-pressed={tab === "compare"}
                    onClick={() => {
                      reset();
                      view("compare");
                    }}
                  >
                    比较当前分支
                  </button>
                )}
                {(Object.keys(labels) as Op[]).map((action) => {
                  if (action !== "create" && target.remote) return null;
                  if (
                    (action === "switch" || action === "delete") &&
                    refs.branch === target.name
                  )
                    return null;
                  return (
                    <button
                      key={action}
                      onClick={() => {
                        reset();
                        select(action);
                        if (action === "rename") name(target.name);
                      }}
                    >
                      {labels[action]}
                    </button>
                  );
                })}
              </div>
              {op && (
                <div>
                  {op === "create" || op === "rename" ? (
                    <>
                      <p>
                        {op === "create"
                          ? "基于 " + target.name + " 创建，不自动切换"
                          : "重命名 " + target.name}
                      </p>
                      <input
                        aria-label="新分支名称"
                        value={dest}
                        maxLength={512}
                        onChange={(e) => name(e.target.value)}
                      />
                    </>
                  ) : (
                    <p>
                      {op === "delete"
                        ? "删除已合并的本地分支 " +
                          target.name +
                          " 及其跟踪设置？"
                        : "从 " +
                          (refs.branch ?? "分离 HEAD") +
                          " 切换到 " +
                          target.name +
                          "，更新工作区。" +
                          (refs.dirty ? "存在本地变更，冲突时停止。" : "")}
                    </p>
                  )}
                  <div className="git-buttons">
                    <button
                      className="solid"
                      disabled={
                        (op === "create" || op === "rename") && !dest.trim()
                      }
                      onClick={apply}
                    >
                      确认{labels[op]}
                    </button>
                    <button onClick={reset}>取消</button>
                  </div>
                </div>
              )}
            </fieldset>
          ) : (
            refs && <small>暂无分支，先完成首次提交。</small>
          )}
          {tab === "history" && target && (
            <Log key={target.id} cwd={cwd} tip={target.id} />
          )}
          {tab === "compare" && target && refs?.head && (
            <>
              <small>
                {refs.branch ?? "HEAD"} → {target.name}
              </small>
              <Comparison
                key={target.id}
                cwd={cwd}
                base={refs.head}
                tip={target.id}
              />
            </>
          )}
          {busy && <small>正在处理…</small>}
          {error && <p role="alert">{error}</p>}
          {result && <small role="status">{result}</small>}
        </>
      )}
    </section>
  );
}
