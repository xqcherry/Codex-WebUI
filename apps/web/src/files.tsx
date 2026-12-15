import { createTwoFilesPatch } from "diff";
import { Code, CopyButton, Diff } from "./code";
import { useMemo, useState, useEffect, useRef } from "react";
import {
  Folder,
  FolderOpen,
  File,
  ChevronRight,
  RefreshCw,
  AtSign,
  ArrowLeft,
  X,
} from "lucide-react";
import { post } from "./api";

type Entry = { name: string; dir: boolean };
type FileData = {
  entries?: Entry[];
  text?: string;
  binary?: boolean;
  truncated?: boolean;
  version?: string;
  error?: string;
};
function useFile(cwd: string, path: string, mode: "list" | "preview") {
  const [data, set] = useState<FileData>();
  const [seq, refresh] = useState(0);
  useEffect(() => {
    const ctrl = new AbortController();
    post("files", { cwd, path, mode }, ctrl.signal)
      .then((result) => {
        if (!ctrl.signal.aborted) set(result);
      })
      .catch((e) => {
        if (!ctrl.signal.aborted) set({ error: e.message });
      });
    return () => ctrl.abort();
  }, [cwd, path, mode, seq]);
  useEffect(() => {
    if (mode !== "preview") return;
    const poll = () => {
      if (!document.hidden) refresh((n) => n + 1);
    };
    const timer = setInterval(poll, 4000);
    window.addEventListener("focus", poll);
    return () => {
      clearInterval(timer);
      window.removeEventListener("focus", poll);
    };
  }, [mode]);
  return { data, retry: () => refresh((n) => n + 1) };
}

type TreeProps = {
  cwd: string;
  path: string;
  choose: (p: string) => void;
  selected: string;
};
function Branch({ cwd, path, choose, selected }: TreeProps) {
  const [expanded, set] = useState(false);
  const name = path.split("/").at(-1);
  return (
    <li>
      <button
        className="node"
        aria-expanded={expanded}
        onClick={() => set(!expanded)}
        title={path}
      >
        <ChevronRight />
        {expanded ? <FolderOpen /> : <Folder />}
        <span>{name}</span>
      </button>
      {expanded && <Directory {...{ cwd, path, choose, selected }} />}
    </li>
  );
}
function Directory({ cwd, path, choose, selected }: TreeProps) {
  const { data, retry } = useFile(cwd, path, "list");
  const [limit, show] = useState(100);
  if (!data) return <small role="status">正在读取目录…</small>;
  if (!data.entries)
    return (
      <button onClick={retry}>
        <RefreshCw />
        {data.error || "目录不可用"} · 重试
      </button>
    );
  if (!data.entries.length) return <small>空目录</small>;
  return (
    <ul>
      {data.entries.slice(0, limit).map((e) => {
        const item = path ? path + "/" + e.name : e.name;
        return e.dir ? (
          <Branch key={item} {...{ cwd, choose, selected }} path={item} />
        ) : (
          <li key={item}>
            <button
              className="node leaf"
              onClick={() => choose(item)}
              title={item}
              aria-current={item === selected ? "true" : undefined}
            >
              <File />
              <span>{e.name}</span>
            </button>
          </li>
        );
      })}
      {data.entries.length > limit && (
        <li>
          <button onClick={() => show((n) => n + 100)}>
            继续显示 · 剩余 {data.entries.length - limit} 项
          </button>
        </li>
      )}
    </ul>
  );
}

export type Reference = (
  path: string,
  selection?: { start: number; end: number; text: string },
) => void;
export function PathActions({
  path,
  insert,
}: {
  path: string;
  insert?: Reference;
}) {
  return (
    <div className="path-actions">
      {insert && (
        <button title="将项目相对路径插入草稿" onClick={() => insert(path)}>
          <AtSign />
          引用路径
        </button>
      )}
      <CopyButton text={path} label="复制相对路径" />
    </div>
  );
}
type Draft = { version: string; base: string; text: string };
type DocumentTab = { path: string; draft?: Draft };
type FileWorkspace = ReturnType<typeof useFileTabs>;
export function Compare({ text, disk }: { text: string; disk: string }) {
  const patch = useMemo(
    () =>
      createTwoFilesPatch("磁盘", "编辑中", disk, text, undefined, undefined, {
        timeout: 150,
      }),
    [text, disk],
  );
  return patch ? (
    <Diff text={patch} />
  ) : (
    <details open>
      <summary>差异较大 · 磁盘内容</summary>
      <pre>{disk}</pre>
      <strong>编辑中</strong>
      <pre>{text}</pre>
    </details>
  );
}
function Preview({
  cwd,
  path,
  insert,
  back,
  workspace,
  refresh,
}: {
  cwd: string;
  path: string;
  insert?: Reference;
  back: () => void;
  workspace: FileWorkspace;
  refresh: () => void;
}) {
  const { data, retry } = useFile(cwd, path, "preview");
  const [operation, setOperation] = useState<{
    tool: "move" | "delete";
    version?: string;
  }>();
  const tool = operation?.tool;
  function setTool(tool?: "move" | "delete") {
    setOperation(tool ? { tool, version: data?.version } : undefined);
  }
  const [busy, wait] = useState(false),
    [error, fail] = useState(""),
    [compare, toggle] = useState(false);
  const editor = useRef<HTMLTextAreaElement>(null);
  const draft = workspace.tabs.find((t) => t.path === path)?.draft;
  const edit = (d?: Draft) => workspace.edit(path, d);
  const conflict = !!draft && !!data && draft.version !== data.version;
  const button = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    button.current?.focus();
  }, []);
  function quote() {
    const el = editor.current;
    if (!el || !insert) return;
    const { selectionStart: a, selectionEnd: b, value } = el;
    const start = value.slice(0, a).split("\n").length;
    const line = value.split("\n")[start - 1];
    const text = a === b ? line : value.slice(a, b);
    const end = start + text.replace(/\n$/, "").split("\n").length - 1;
    insert(path, { start, end, text });
  }
  async function submit(op: "save" | "move" | "delete", to?: string) {
    if (busy || !data?.version || conflict) return;
    if (op !== "save" && operation?.version !== data.version) {
      fail("文件已变化，请核对后重新操作");
      setTool();
      return;
    }
    if (op === "move" && workspace.tabs.some((t) => t.path === to)) {
      fail("请先关闭目标标签");
      return;
    }
    wait(true);
    fail("");
    try {
      await post("files/edit", {
        cwd,
        path,
        op,
        to,
        version: draft?.version ?? data.version,
        text: op === "save" ? draft?.text : undefined,
      });
      if (op === "save") {
        workspace.saved(path, draft!);
        retry();
      } else {
        workspace.close(path);
        if (to) workspace.select(to);
      }
      refresh();
    } catch (e) {
      fail((e as Error).message);
      retry();
    } finally {
      wait(false);
    }
  }
  return (
    <section className="preview">
      <button ref={button} onClick={back}>
        <ArrowLeft />
        返回文件树
      </button>
      <b>{path}</b>
      <PathActions path={path} insert={insert} />
      {!data && <small role="status">正在读取文件…</small>}
      {data?.error && (
        <button onClick={retry}>
          <RefreshCw />
          {data.error} · 重试
        </button>
      )}
      {data?.binary && <small>二进制文件，无法预览</small>}
      {data?.truncated && <small>仅显示前 1 MiB · 禁止覆盖</small>}
      {error && <p role="alert">{error}</p>}
      {draft ? (
        <>
          <div className="file-ops">
            <button
              disabled={
                busy || !data?.version || conflict || draft.text === draft.base
              }
              onClick={() => submit("save")}
            >
              保存文件
            </button>
            <button
              disabled={busy}
              onClick={() => {
                if (draft.text === draft.base || confirm("放弃未保存的编辑？"))
                  edit();
              }}
            >
              取消编辑
            </button>
            <button aria-pressed={compare} onClick={() => toggle(!compare)}>
              比较差异
            </button>
            {insert && <button onClick={quote}>引用选区或当前行</button>}
          </div>
          <textarea
            aria-label="文件内容"
            className="file-editor"
            spellCheck={false}
            autoFocus
            ref={editor}
            value={draft.text}
            readOnly={busy}
            onChange={(e) => {
              const text = e.target.value;
              edit({
                ...draft,
                text: draft.base.includes("\r\n")
                  ? text.replaceAll("\n", "\r\n")
                  : text,
              });
            }}
            onKeyDown={(e) => {
              if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "s") {
                e.preventDefault();
                if (!e.nativeEvent.isComposing && draft.text !== draft.base)
                  submit("save");
              }
            }}
          />
          {conflict && (
            <p role="alert">
              磁盘版本已变化。已保留编辑，请比较后手动合并。
              {data?.version && (
                <button
                  onClick={() =>
                    edit({ ...draft, base: data.text!, version: data.version! })
                  }
                >
                  已核对，基于新版本继续编辑
                </button>
              )}
            </p>
          )}
          {(compare || conflict) && data?.text !== undefined && (
            <Compare disk={data.text} text={draft.text} />
          )}
        </>
      ) : (
        <>
          {data?.version && (
            <div className="file-ops">
              <button
                onClick={() => {
                  setTool(undefined);
                  edit({
                    base: data.text!,
                    text: data.text!,
                    version: data.version!,
                  });
                }}
              >
                编辑文件
              </button>
              <button onClick={() => setTool("move")}>重命名或移动</button>
              <button onClick={() => setTool("delete")}>删除文件</button>
            </div>
          )}
          {tool && (
            <form
              className="file-ops"
              onSubmit={(e) => {
                e.preventDefault();
                submit(
                  tool,
                  tool === "move"
                    ? String(new FormData(e.currentTarget).get("to"))
                    : undefined,
                );
              }}
            >
              {tool === "move" ? (
                <input
                  name="to"
                  required
                  defaultValue={path}
                  aria-label="目标相对路径"
                />
              ) : (
                <span>永久删除 {path}？</span>
              )}
              <button disabled={busy}>
                {tool === "move" ? "确认移动" : "确认删除"}
              </button>
              <button type="button" onClick={() => setTool(undefined)}>
                取消
              </button>
            </form>
          )}
          {data?.text !== undefined && (
            <Code
              text={data.text}
              language={path.includes(".") ? path.split(".").pop()! : ""}
            />
          )}
        </>
      )}
    </section>
  );
}
type Workspace = { active: string; tabs: DocumentTab[] };
export function useFileTabs(cwd: string) {
  const [projects, set] = useState<Record<string, Workspace>>({});
  const empty: Workspace = { active: "", tabs: [] };
  const workspace = projects[cwd] ?? empty;
  function update(fn: (old: Workspace) => Workspace) {
    set((all) => ({ ...all, [cwd]: fn(all[cwd] ?? empty) }));
  }
  function select(path: string) {
    update((w) => ({
      active: path,
      tabs:
        path && !w.tabs.some((t) => t.path === path)
          ? [...w.tabs, { path }]
          : w.tabs,
    }));
  }
  function close(path: string) {
    update((w) => {
      const tabs = w.tabs.filter((t) => t.path !== path);
      return {
        tabs,
        active: w.active === path ? (tabs.at(-1)?.path ?? "") : w.active,
      };
    });
  }
  function edit(path: string, draft?: Draft) {
    update((w) => ({
      ...w,
      tabs: w.tabs.map((t) => (t.path === path ? { path, draft } : t)),
    }));
  }
  function saved(path: string, submitted: Draft) {
    update((w) => ({
      ...w,
      tabs: w.tabs.map((t) =>
        t.path === path && t.draft === submitted ? { path } : t,
      ),
    }));
  }
  const dirty = Object.values(projects).some((w) =>
    w.tabs.some((t) => t.draft && t.draft.text !== t.draft.base),
  );
  return {
    ...workspace,
    select,
    close,
    edit,
    saved,
    dirty,
    dirtyAt: (path: string) =>
      projects[path]?.tabs.some(
        (t) => t.draft && t.draft.text !== t.draft.base,
      ) ?? false,
  };
}
function SearchFiles({
  cwd,
  choose,
}: {
  cwd: string;
  choose: (path: string) => void;
}) {
  const [query, type] = useState("");
  const [result, set] = useState<{
    matches: string[];
    partial: boolean;
    error?: string;
  }>();
  useEffect(() => {
    set(undefined);
    if (!query.trim()) return;
    const controller = new AbortController();
    const { signal } = controller;
    const timer = setTimeout(
      () =>
        post("files/search", { cwd, query }, signal)
          .then((r) => {
            if (!signal.aborted) set(r);
          })
          .catch((e) => {
            if (!signal.aborted)
              set({ matches: [], partial: false, error: e.message });
          }),
      200,
    );
    return () => {
      controller.abort();
      clearTimeout(timer);
    };
  }, [cwd, query]);
  function open(path: string) {
    type("");
    choose(path);
  }
  return (
    <div className="file-search">
      <input
        aria-label="搜索项目文件"
        type="search"
        placeholder="搜索文件名或路径"
        maxLength={256}
        value={query}
        onChange={(e) => {
          set(undefined);
          type(e.target.value);
        }}
        onKeyDown={(e) => {
          if (e.nativeEvent.isComposing) return;
          if (e.key === "Enter" && result?.matches.length) {
            e.preventDefault();
            open(result.matches[0]);
          }
          if (e.key === "Escape" && query) {
            e.stopPropagation();
            type("");
          }
        }}
      />
      {!!query.trim() && (
        <div>
          {!result ? (
            <small>正在搜索…</small>
          ) : result.matches.length ? (
            result.matches.map((p) => (
              <button key={p} title={p} onClick={() => open(p)}>
                <File />
                {p}
              </button>
            ))
          ) : (
            <small>{result.error || "未找到匹配文件"}</small>
          )}
          {result?.partial && (
            <small>部分结果 · 限 100 项，默认跳过依赖与构建目录</small>
          )}
        </div>
      )}
    </div>
  );
}
export function Files({
  cwd,
  insert,
  workspace,
}: {
  cwd: string;
  insert?: Reference;
  workspace: ReturnType<typeof useFileTabs>;
}) {
  const { active: path, tabs, select, close } = workspace;
  const [creating, create] = useState(false),
    [error, fail] = useState("");
  const [selected, remember] = useState("");
  const [revision, refresh] = useState(0);
  const tree = useRef<HTMLDivElement>(null);
  const scroll = useRef(0);
  function choose(next: string) {
    scroll.current = tree.current?.parentElement?.scrollTop ?? 0;
    remember(next);
    select(next);
  }
  function back() {
    select("");
    requestAnimationFrame(() => {
      const nav = tree.current?.parentElement;
      if (nav) nav.scrollTop = scroll.current;
      tree.current
        ?.querySelector<HTMLButtonElement>("[aria-current]")
        ?.focus({ preventScroll: true });
    });
  }
  return (
    <>
      <SearchFiles cwd={cwd} choose={choose} />
      {!!tabs.length && (
        <div className="file-tabs">
          {tabs.map((t) => (
            <div key={t.path}>
              <button
                title={t.path}
                aria-pressed={t.path === path}
                onClick={() => select(t.path)}
              >
                {t.draft && t.draft.text !== t.draft.base ? "● " : ""}
                {t.path.split("/").at(-1)}
              </button>
              <button
                title={"关闭 " + t.path}
                onClick={() => {
                  if (
                    !t.draft ||
                    t.draft.text === t.draft.base ||
                    confirm("放弃未保存的编辑？")
                  )
                    close(t.path);
                }}
              >
                <X />
              </button>
            </div>
          ))}
        </div>
      )}
      <div ref={tree} hidden={!!path} className="file-tree">
        <div className="bar">
          <small>项目文件</small>
          <button onClick={() => create(true)}>新建文件</button>
          <button title="刷新文件树" onClick={() => refresh((n) => n + 1)}>
            <RefreshCw />
          </button>
        </div>
        {creating && (
          <form
            className="file-ops"
            onSubmit={async (e) => {
              e.preventDefault();
              const path = String(new FormData(e.currentTarget).get("path"));
              try {
                await post("files/edit", { op: "create", cwd, path });
                refresh((n) => n + 1);
                create(false);
                fail("");
                choose(path);
              } catch (e) {
                fail((e as Error).message);
              }
            }}
          >
            <input name="path" autoFocus required aria-label="新文件相对路径" />
            <button>创建</button>
            <button
              type="button"
              onClick={() => {
                create(false);
                fail("");
              }}
            >
              取消
            </button>
            {error && <p role="alert">{error}</p>}
          </form>
        )}
        <Directory
          key={revision}
          cwd={cwd}
          path=""
          choose={choose}
          selected={selected}
        />
      </div>
      {path && (
        <Preview
          key={path}
          refresh={() => refresh((n) => n + 1)}
          {...{ cwd, path, back, insert, workspace }}
        />
      )}
    </>
  );
}
