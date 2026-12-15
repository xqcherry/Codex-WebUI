import { ChoiceMenu } from "./select";
import { useState, useEffect } from "react";
import { post } from "./api";
import { Compare } from "./files";
type FileState = {
  text: string;
  path: string;
  version: string;
  exists: boolean;
  restore: boolean;
  overridden: boolean;
};
type Plan = {
  expected: string;
  restore: boolean;
  text: string;
  remove: boolean;
};
type Draft = { text: string; version: string; cwd?: string };
export function useInstructions() {
  const [drafts, set] = useState<Record<string, Draft>>({});
  function edit(key: string, value?: Draft) {
    set((old) => {
      const next = { ...old };
      if (value) next[key] = value;
      else delete next[key];
      return next;
    });
  }
  return {
    drafts,
    edit,
    dirty: Object.keys(drafts).length > 0,
    dirtyAt: (path: string) =>
      Object.values(drafts).some((d) => d.cwd === path),
  };
}
type Store = ReturnType<typeof useInstructions>;
export function Instructions({
  cwd,
  store,
  back,
}: {
  cwd?: string;
  store: Store;
  back: () => void;
}) {
  const [project, scope] = useState(!!cwd),
    [filename, select] = useState("AGENTS.md");
  const path = project ? cwd : undefined;
  const id = JSON.stringify([path, filename]);
  return (
    <section className="defaultsPanel">
      <div className="settingIndex">
        <button aria-pressed={!project} onClick={() => scope(false)}>
          全局
        </button>
        {cwd && (
          <button aria-pressed={project} onClick={() => scope(true)}>
            当前项目
          </button>
        )}
      </div>
      <ChoiceMenu
        label="指令文件"
        value={filename}
        change={select}
        choices={["AGENTS.md", "AGENTS.override.md"].map((name) => [
          name,
          name,
        ])}
      />
      <Editor
        key={id}
        cwd={path}
        filename={filename}
        draft={store.drafts[id]}
        edit={(v) => store.edit(id, v)}
      />
      <button onClick={back}>返回设置</button>
    </section>
  );
}
function Editor({
  cwd,
  filename,
  draft,
  edit,
}: {
  cwd?: string;
  filename: string;
  draft?: Draft;
  edit: (v?: Draft) => void;
}) {
  const [data, set] = useState<FileState>(),
    [plan, preview] = useState<Plan>(),
    [busy, wait] = useState(false),
    [error, warn] = useState(""),
    [revision, refresh] = useState(0),
    [message, notify] = useState("");
  useEffect(() => {
    const c = new AbortController();
    post("instructions", { cwd, filename, op: "read" }, c.signal)
      .then((r) => {
        if (!c.signal.aborted) set(r);
      })
      .catch((e) => {
        if (!c.signal.aborted) warn(e.message);
      });
    return () => c.abort();
  }, [cwd, filename, revision]);
  function reload() {
    set(undefined);
    warn("");
    preview(undefined);
    refresh((n) => n + 1);
  }
  async function submit(restore: boolean) {
    if (!data || busy) return;
    wait(true);
    warn("");
    notify("");
    try {
      const result = await post("instructions", {
        cwd,
        filename,
        version: data.version,
        expected: plan?.expected,
        ...(restore ? { op: "restore" } : { op: "save", text: draft?.text }),
      });
      if (!plan) {
        preview({ ...result, restore });
        return;
      }
      edit();
      reload();
      notify("已核对磁盘内容，新会话会重新加载指令。");
    } catch (e) {
      warn((e as Error).message);
      preview(undefined);
    } finally {
      wait(false);
    }
  }
  const stale = draft && draft.version !== data?.version;
  return (
    <>
      {error && <p role="alert">{error}</p>}
      {message && <p role="status">{message}</p>}
      {data ? (
        <>
          <code>{data.path}</code>
          {data.overridden && (
            <p role="alert">同目录 AGENTS.override.md 优先生效。</p>
          )}
          {plan ? (
            <>
              <strong>
                {plan.remove
                  ? "恢复到文件创建前，将移除此文件"
                  : "核对指令修改"}
              </strong>
              <Compare disk={data.text} text={plan.text} />
              <button
                className="solid"
                disabled={busy}
                onClick={() => submit(plan.restore)}
              >
                {plan.restore ? "确认恢复" : "确认保存"}
              </button>
              <button disabled={busy} onClick={() => preview(undefined)}>
                返回编辑
              </button>
            </>
          ) : (
            <>
              <small>
                {data.exists ? "已存在" : "尚未创建"} ·{" "}
                {cwd ? "项目根目录" : "所有项目"} ·
                指令会影响后续任务，请勿写入凭据。
              </small>
              <textarea
                rows={12}
                spellCheck={false}
                aria-label="指令正文"
                disabled={busy}
                value={draft?.text ?? data.text}
                onChange={(e) => {
                  notify("");
                  const value = e.target.value;
                  edit(
                    value === data.text
                      ? undefined
                      : {
                          text: value,
                          version: draft?.version ?? data.version,
                          cwd,
                        },
                  );
                }}
              />
              {draft && stale && (
                <>
                  <p role="alert">磁盘内容已变化，核对差异后再使用草稿。</p>
                  <Compare disk={data.text} text={draft.text} />
                  <button
                    onClick={() => edit({ ...draft, version: data.version })}
                  >
                    保留草稿并使用最新基线
                  </button>
                </>
              )}
              {draft ? (
                <>
                  <button
                    disabled={busy || stale}
                    className="solid"
                    onClick={() => submit(false)}
                  >
                    预览指令修改
                  </button>
                  <button disabled={busy} onClick={() => edit()}>
                    放弃指令草稿
                  </button>
                </>
              ) : (
                data.restore && (
                  <button disabled={busy} onClick={() => submit(true)}>
                    恢复上次指令
                  </button>
                )
              )}
            </>
          )}
        </>
      ) : (
        !error && <p>读取指令文件…</p>
      )}
      {!plan && (
        <button
          disabled={busy}
          onClick={() => {
            notify("");
            reload();
          }}
        >
          重新读取
        </button>
      )}
    </>
  );
}
