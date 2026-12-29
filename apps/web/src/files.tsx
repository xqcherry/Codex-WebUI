import { AppError } from "./issue";
import {
  IssueView,
  useIssue,
  useResource,
  type IssueValue,
} from "./issue-view";
import { useLocale } from "./i18n";
import { createTwoFilesPatch } from "diff";
import { Code, CopyButton, Diff } from "./code";
import {
  useLayoutEffect,
  type MouseEvent,
  useMemo,
  useState,
  useEffect,
  useRef,
  useCallback,
} from "react";
import Markdown from "./markdown";
import gfm from "remark-gfm";
import type { LineRange } from "./resource-link";
import {
  Ellipsis,
  Download,
  Copy,
  FileText,
  Folder,
  FolderOpen,
  LockKeyhole,
  File,
  ChevronRight,
  AtSign,
  ArrowLeft,
  X,
} from "lucide-react";
import { post } from "./api";
import { PreviewGrant } from "./preview-folders";

type Entry = { name: string; dir: boolean; readOnly?: boolean };
type FileData = {
  readOnly?: boolean;
  needsAccess?: string;
  entries?: Entry[];
  text?: string;
  binary?: boolean;
  image?: string;
  truncated?: boolean;
  version?: string;
};
function useFile(
  cwd: string,
  path: string,
  mode: "list" | "preview",
  revision = 0,
  enabled = true,
) {
  const [seq, refresh] = useState(0);
  const { data, issue, pending } = useResource<FileData>(
    JSON.stringify([mode, cwd, path]),
    (signal, report) =>
      mode === "preview"
        ? post("files/preview", { cwd: cwd || undefined, path }, signal, report)
        : post("files", { cwd, path, mode }, signal, report),
    JSON.stringify([revision, seq]),
    {
      enabled,
      pollMs: (value) =>
        mode === "preview" && !value.needsAccess ? 4000 : undefined,
    },
  );
  const revalidate = useCallback(() => refresh((n) => n + 1), []);
  useEffect(() => {
    if (!enabled || !data || issue || pending || data.needsAccess) return;
    window.addEventListener("focus", revalidate);
    return () => window.removeEventListener("focus", revalidate);
  }, [data, issue, pending, revalidate, enabled]);
  return { data, issue, pending, revalidate };
}

async function downloadFile(cwd: string, path: string) {
  const blob: Blob = await post("files/download", { cwd, path });
  const href = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = href;
  a.download = path.split("/").at(-1) || "file";
  a.click();
  setTimeout(() => URL.revokeObjectURL(href), 30000);
}

type Target = {
  path: string;
  kind: "file" | "dir" | "preview";
  x: number;
  y: number;
  trigger: HTMLElement;
};
type TreeProps = {
  revision: number;
  enabled: boolean;
  menu: (target: Target) => void;
  cwd: string;
  path: string;
  choose: (p: string) => void;
  selected: string;
};
function treeActions(
  path: string,
  kind: Target["kind"],
  menu: TreeProps["menu"],
  label: string,
) {
  function open(e: MouseEvent<HTMLElement>) {
    e.preventDefault();
    const trigger = e.currentTarget;
    const rect = trigger.getBoundingClientRect();
    const pointer = e.type === "contextmenu" && (e.clientX || e.clientY);
    menu({
      path,
      kind,
      trigger,
      x: pointer ? e.clientX : rect.left,
      y: pointer ? e.clientY : rect.bottom,
    });
  }
  return {
    onContextMenu: open,
    onKeyDown: (e: React.KeyboardEvent<HTMLElement>) => {
      if (e.key === "ContextMenu" || (e.shiftKey && e.key === "F10")) {
        e.preventDefault();
        const trigger = e.currentTarget;
        const rect = trigger.getBoundingClientRect();
        menu({ path, kind, trigger, x: rect.left, y: rect.bottom });
      }
    },
    more: (
      <button
        className="tree-more"
        aria-label={label + " · " + path}
        onClick={open}
      >
        <Ellipsis />
      </button>
    ),
  };
}

function Branch({
  cwd,
  path,
  choose,
  selected,
  menu,
  revision,
  enabled,
}: TreeProps) {
  const [expanded, set] = useState(false);
  const { t: tr } = useLocale();
  const { more, ...events } = treeActions(path, "dir", menu, tr("更多操作"));
  const name = path.split("/").at(-1);
  return (
    <li>
      <div className="tree-row">
        <button
          {...events}
          className="node"
          aria-expanded={expanded}
          onClick={() => set(!expanded)}
          title={path}
        >
          <ChevronRight />
          {expanded ? <FolderOpen /> : <Folder />}
          <span>{name}</span>
        </button>
        {more}
      </div>
      {expanded && (
        <Directory
          {...{ cwd, path, choose, selected, menu, revision, enabled }}
        />
      )}
    </li>
  );
}
function Directory({
  cwd,
  path,
  choose,
  selected,
  menu,
  revision,
  enabled,
}: TreeProps) {
  const { t: tr } = useLocale();
  const { data, issue } = useFile(cwd, path, "list", revision, enabled);
  const [limit, show] = useState(100);
  if (issue && !data) return <IssueView issue={issue} />;
  if (!data) return <small role="status">{tr("正在读取目录…")}</small>;
  if (!data.entries) return <IssueView issue={tr("目录不可用")} />;
  if (!data.entries.length)
    return issue ? <IssueView issue={issue} /> : <small>{tr("空目录")}</small>;
  return (
    <ul>
      {issue && (
        <li>
          <IssueView issue={issue} />
        </li>
      )}
      {data.entries.slice(0, limit).map((e) => {
        const item = path ? path + "/" + e.name : e.name;
        if (e.dir)
          return (
            <Branch
              key={item}
              {...{ cwd, choose, selected, menu, revision, enabled }}
              path={item}
            />
          );
        const { more, ...events } = treeActions(
          item,
          e.readOnly ? "preview" : "file",
          menu,
          tr("更多操作"),
        );
        return (
          <li key={item}>
            <div className="tree-row">
              <button
                {...events}
                className="node leaf"
                onClick={() => choose(item)}
                title={item}
                aria-current={item === selected ? "true" : undefined}
              >
                {e.readOnly ? (
                  <LockKeyhole aria-label={tr("只读预览")} />
                ) : (
                  <File />
                )}
                <span>{e.name}</span>
              </button>
              {more}
            </div>
          </li>
        );
      })}
      {data.entries.length > limit && (
        <li>
          <button onClick={() => show((n) => n + 100)}>
            {tr("继续显示 · 剩余")} {data.entries.length - limit} {tr("项")}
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
function ReadOnlyBadge() {
  const { t: tr } = useLocale();
  return (
    <small className="preview-locked">
      <LockKeyhole aria-hidden />
      {tr("只读预览")}
    </small>
  );
}
export function PathActions({
  path,
  insert,
  readOnly,
}: {
  path: string;
  insert?: Reference;
  readOnly?: boolean;
}) {
  const { t: tr } = useLocale();
  return (
    <div className="path-actions">
      {readOnly && <ReadOnlyBadge />}
      {insert && (
        <button
          title={tr("将项目相对路径插入草稿")}
          onClick={() => insert(path)}
        >
          <AtSign />
          {tr("引用路径")}
        </button>
      )}
      <CopyButton text={path} label={tr("复制相对路径")} />
    </div>
  );
}
type Draft = { version: string; base: string; text: string };
type DocumentTab = {
  path: string;
  draft?: Draft;
  lines?: LineRange;
  linked?: boolean;
};
type FileWorkspace = ReturnType<typeof useFileTabs>;
export function Compare({ text, disk }: { text: string; disk: string }) {
  const { t: tr } = useLocale();
  const patch = useMemo(
    () =>
      createTwoFilesPatch(
        tr("磁盘"),
        tr("编辑中"),
        disk,
        text,
        undefined,
        undefined,
        {
          timeout: 150,
        },
      ),
    [text, disk, tr],
  );
  return patch ? (
    <Diff text={patch} />
  ) : (
    <details open>
      <summary>{tr("差异较大 · 磁盘内容")}</summary>
      <pre>{disk}</pre>
      <strong>{tr("编辑中")}</strong>
      <pre>{text}</pre>
    </details>
  );
}
function PreviewState({
  data,
  revalidate,
  path,
  issue,
}: {
  data?: FileData;
  revalidate: () => void;
  issue: IssueValue;
  path: string;
}) {
  const { t: tr } = useLocale();
  if (issue) return <IssueView issue={issue} className="preview-notice" />;
  if (!data) return <small role="status">{tr("正在读取文件…")}</small>;
  if (data.needsAccess)
    return (
      <div className="preview-notice">
        <div role="alert">
          <span>{tr("此文件不在可用的已授权项目内")}</span>
        </div>
        <PreviewGrant folder={data.needsAccess} granted={revalidate} />
      </div>
    );
  return (
    <>
      {data.image ? (
        <img className="file-image" src={data.image} alt={path} />
      ) : (
        data.binary && (
          <small>
            {data.readOnly
              ? tr("只读预览支持文本和不超过 1 MiB 的常见图片")
              : tr("此类型请下载查看")}
          </small>
        )
      )}
      {data.truncated && <small>{tr("仅显示前 1 MiB · 禁止覆盖")}</small>}
    </>
  );
}

// External previews don't mount the project workspace or populate editable tabs.
export function ExternalPreview({
  file,
  lines,
}: {
  file: string;
  lines?: LineRange;
}) {
  const { t: tr } = useLocale();
  const { data, revalidate, issue } = useFile("", file, "preview");
  const [source, showSource] = useState(false);
  return (
    <section className="preview external-preview">
      <b>
        <bdi dir="ltr">{file.split("/").at(-1)}</bdi>
      </b>
      <div className="preview-origin">
        <span>{tr("来源")}</span>
        <bdi dir="ltr">{file}</bdi>
        <CopyButton text={file} label="复制路径" />
      </div>
      {data?.readOnly && <ReadOnlyBadge />}
      <PreviewState
        data={data}
        issue={issue}
        revalidate={revalidate}
        path={file}
      />
      {data?.text !== undefined && (
        <FileContents
          text={data.text}
          path={file}
          focusLines={lines}
          linked
          truncated={data.truncated}
          source={source}
          showSource={showSource}
        />
      )}
    </section>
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
  const { t: tr } = useLocale();
  const { data, revalidate, issue, pending } = useFile(cwd, path, "preview");
  const [source, showSource] = useState(false);
  const [downloading, setDownloading] = useState(false);
  const [operation, setOperation] = useState<{
    tool: "move" | "delete";
    version?: string;
  }>();
  const tool = operation?.tool;
  function setTool(tool?: "move" | "delete") {
    setOperation(tool ? { tool, version: data?.version } : undefined);
  }
  const [busy, wait] = useState(false),
    [error, fail] = useIssue(),
    [compare, toggle] = useState(false);
  const editor = useRef<HTMLTextAreaElement>(null);
  const tab = workspace.tabs.find((t) => t.path === path);
  const draft = tab?.draft;
  const lines = tab?.lines;
  const edit = (d?: Draft) => workspace.edit(path, d);
  const [unverified, verify] = useState<Draft>();
  const [confirmed, mark] = useState(false);
  const conflict = !!draft && !!data && draft.version !== data.version;
  // A lost save response is reconciled against a fresh, complete snapshot.
  // Never drop edits entered after the original request was submitted.
  useEffect(() => {
    if (
      !unverified ||
      issue ||
      pending ||
      !data?.version ||
      data.version === unverified.version
    )
      return;
    if (data.text === unverified.text && !data.truncated && !data.readOnly) {
      workspace.saved(path, unverified);
      fail();
      mark(true);
    }
    verify(undefined);
  }, [data, unverified, issue, pending]);
  const button = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    button.current?.focus({ preventScroll: true });
  }, []);
  const editing = !!draft;
  useEffect(() => {
    const el = editor.current;
    if (!lines || !editing || !el) return;
    const rows = el.value.split("\n");
    if (lines.start > rows.length) return;
    const start = rows
      .slice(0, lines.start - 1)
      .reduce((sum, row) => sum + row.length + 1, 0);
    const end =
      start + rows.slice(lines.start - 1, lines.end).join("\n").length;
    el.focus({ preventScroll: true });
    el.setSelectionRange(start, end);
  }, [lines, editing]);
  async function download() {
    setDownloading(true);
    fail("");
    try {
      await downloadFile(cwd, path);
    } catch (e) {
      fail(e);
    } finally {
      setDownloading(false);
    }
  }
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
    if (
      busy ||
      issue ||
      pending ||
      !data?.version ||
      conflict ||
      unverified ||
      data.readOnly
    )
      return;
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
    mark(false);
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
        revalidate();
      } else {
        workspace.close(path);
        if (to) workspace.select(to);
      }
      refresh();
    } catch (e) {
      fail(e);
      if (e instanceof AppError && e.issue.recovery === "reconcile") {
        if (op === "save") verify(draft);
        else setTool();
        refresh();
      }
      revalidate();
    } finally {
      wait(false);
    }
  }
  return (
    <section className="preview">
      <button ref={button} onClick={back}>
        <ArrowLeft />
        {tr("返回文件树")}
      </button>
      <b>{path}</b>
      <PathActions
        path={path}
        readOnly={data?.readOnly}
        insert={!data || data.readOnly || issue ? undefined : insert}
      />
      <PreviewState
        data={data}
        issue={issue}
        revalidate={revalidate}
        path={path}
      />
      {!data?.readOnly && (data?.binary || data?.truncated) && (
        <button disabled={downloading} onClick={download}>
          {downloading ? tr("正在读取…") : tr("下载文件")}
        </button>
      )}
      {!issue && !conflict && <IssueView issue={error} />}
      {confirmed && (
        <small role="status">{tr("当前值与编辑一致，未重复写入")}</small>
      )}
      {unverified && !pending && !issue && !conflict && (
        <button
          onClick={() => {
            verify(undefined);
            fail();
            toggle(true);
          }}
        >
          {tr("已核对磁盘版本")}
        </button>
      )}
      {draft ? (
        <>
          <div className="file-ops">
            <button
              disabled={
                busy ||
                !!issue ||
                pending ||
                !!unverified ||
                !data?.version ||
                !!data.readOnly ||
                conflict ||
                draft.text === draft.base
              }
              onClick={() => submit("save")}
            >
              {tr("保存文件")}
            </button>
            <button
              disabled={busy}
              onClick={() => {
                if (
                  draft.text === draft.base ||
                  confirm(tr("放弃未保存的编辑？"))
                )
                  edit();
              }}
            >
              {tr("取消编辑")}
            </button>
            <button aria-pressed={compare} onClick={() => toggle(!compare)}>
              {tr("比较差异")}
            </button>
            {insert && (
              <button onClick={quote}>{tr("引用选区或当前行")}</button>
            )}
          </div>
          <textarea
            aria-label={tr("文件内容")}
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
              {tr("磁盘版本已变化。已保留编辑，请比较后手动合并")}{" "}
              {data?.version &&
                !issue &&
                !pending &&
                data.text !== undefined &&
                !data.readOnly && (
                  <button
                    onClick={() => {
                      fail();
                      verify(undefined);
                      edit({
                        ...draft,
                        base: data.text!,
                        version: data.version!,
                      });
                    }}
                  >
                    {tr("已核对，基于新版本继续编辑")}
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
          {data?.version && !issue && !data.readOnly && (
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
                {tr("编辑文件")}
              </button>
              <button onClick={() => setTool("move")}>
                {tr("重命名或移动")}
              </button>
              <button onClick={() => setTool("delete")}>
                {tr("删除文件")}
              </button>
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
                  aria-label={tr("目标相对路径")}
                />
              ) : (
                <span>
                  {tr("永久删除")} {path}？
                </span>
              )}
              <button disabled={busy || !!issue || pending}>
                {tool === "move" ? tr("确认移动") : tr("确认删除")}
              </button>
              <button type="button" onClick={() => setTool(undefined)}>
                {tr("取消")}
              </button>
            </form>
          )}
          {data?.text !== undefined && (
            <FileContents
              text={data.text}
              path={path}
              focusLines={lines}
              linked={tab?.linked}
              truncated={data.truncated}
              source={source}
              showSource={showSource}
            />
          )}
        </>
      )}
    </section>
  );
}

function FileContents({
  text,
  path,
  focusLines,
  linked,
  truncated,
  source,
  showSource,
}: {
  text: string;
  path: string;
  focusLines?: LineRange;
  linked?: boolean;
  truncated?: boolean;
  source: boolean;
  showSource: (source: boolean) => void;
}) {
  const { t: tr } = useLocale();
  const language = path.includes(".")
    ? path.split(".").pop()!.toLowerCase()
    : "";
  const special =
    linked &&
    !truncated &&
    !focusLines &&
    ["md", "markdown", "patch", "diff", "json"].includes(language);
  let code = text;
  let firstLine = 1;
  let inRange = true;
  if (focusLines) {
    const rows = text.split("\n");
    inRange = focusLines.start <= rows.length;
    if (inRange && (text.length > 200000 || rows.length > 5000)) {
      firstLine = Math.max(1, focusLines.start - 12);
      code = rows
        .slice(
          firstLine - 1,
          Math.min(
            focusLines.start + 200,
            Math.max(focusLines.end, focusLines.start + 12),
          ),
        )
        .join("\n");
    }
  } else if (special && !source && language === "json") {
    try {
      code = JSON.stringify(JSON.parse(text), null, 2);
    } catch {
      /* Show original text. */
    }
  }
  return (
    <>
      {special && (
        <button aria-pressed={source} onClick={() => showSource(!source)}>
          {source ? tr("查看预览") : tr("查看源码")}
        </button>
      )}
      {!inRange && <p role="status">{tr("预览中没有所链接的行号")}</p>}
      {special && !source && (language === "md" || language === "markdown") ? (
        <article className="markdown file-markdown">
          <Markdown
            skipHtml
            remarkPlugins={[gfm]}
            components={{
              img: ({ alt }) => <span>{alt}</span>,
            }}
          >
            {text}
          </Markdown>
        </article>
      ) : special && !source && ["patch", "diff"].includes(language) ? (
        <Diff text={text} />
      ) : (
        <Code
          text={code}
          language={language}
          focusLines={focusLines}
          firstLine={firstLine}
        />
      )}
    </>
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
  const selectAt = useCallback(
    (target: string, path: string, linked = false, lines?: LineRange) => {
      set((all) => {
        const w = all[target] ?? { active: "", tabs: [] };
        const tabs = !path
          ? w.tabs
          : w.tabs.some((t) => t.path === path)
            ? linked
              ? w.tabs.map((t) =>
                  t.path === path ? { ...t, lines, linked } : t,
                )
              : w.tabs
            : [...w.tabs, { path, lines, linked }];
        return { ...all, [target]: { active: path, tabs } };
      });
    },
    [],
  );
  function select(path: string) {
    selectAt(cwd, path);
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
      tabs: w.tabs.map((t) => (t.path === path ? { ...t, draft } : t)),
    }));
  }
  function saved(path: string, submitted: Draft) {
    update((w) => ({
      ...w,
      tabs: w.tabs.map((t) =>
        t.path === path && t.draft === submitted
          ? { ...t, draft: undefined }
          : t,
      ),
    }));
  }
  const dirty = Object.values(projects).some((w) =>
    w.tabs.some((t) => t.draft && t.draft.text !== t.draft.base),
  );
  return {
    ...workspace,
    select,
    selectAt,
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
  const { t: tr } = useLocale();
  const [query, type] = useState("");
  const { data: result, issue } = useResource<{
    matches: string[];
    partial: boolean;
  }>(
    query.trim() ? JSON.stringify([cwd, query]) : undefined,
    (signal, report) => post("files/search", { cwd, query }, signal, report),
    0,
    { debounceMs: 200 },
  );
  function open(path: string) {
    type("");
    choose(path);
  }
  return (
    <div className="file-search">
      <input
        aria-label={tr("搜索项目文件")}
        type="search"
        placeholder={tr("搜索文件名或路径")}
        maxLength={256}
        value={query}
        onChange={(e) => {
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
          {issue ? (
            <IssueView issue={issue} />
          ) : !result ? (
            <small>{tr("正在搜索…")}</small>
          ) : result.matches.length ? (
            result.matches.map((p) => (
              <button key={p} title={p} onClick={() => open(p)}>
                <File />
                {p}
              </button>
            ))
          ) : (
            <small>{tr("未找到匹配文件")}</small>
          )}
          {result?.partial && (
            <small>{tr("部分结果 · 限 100 项，默认跳过依赖与构建目录")}</small>
          )}
        </div>
      )}
    </div>
  );
}
function TreeMenu({
  target,
  close,
  choose,
  insert,
  download,
}: {
  target: Target;
  close: () => void;
  choose: (p: string) => void;
  insert?: Reference;
  download: () => void;
}) {
  const { t: tr } = useLocale();
  const ref = useRef<HTMLDivElement>(null);
  const { path, kind, trigger, x, y } = target;
  const name = path.split("/").at(-1)!;
  const [notice, report] = useState("");
  useLayoutEffect(() => {
    const el = ref.current!;
    // Firefox fires contextmenu before pointerup, which dismisses an auto popover.
    function outside(e: Event) {
      if (!el.contains(e.target as Node)) el.hidePopover();
    }
    document.addEventListener("pointerdown", outside, true);
    document.addEventListener("focusin", outside, true);
    el.showPopover();
    const place = () => {
      el.style.left =
        Math.max(8, Math.min(x, innerWidth - el.offsetWidth - 8)) + "px";
      el.style.top =
        Math.max(8, Math.min(y, innerHeight - el.offsetHeight - 8)) + "px";
    };
    place();
    el.querySelector("button")?.focus({ preventScroll: true });
    const observer = new ResizeObserver(place);
    observer.observe(el);
    window.addEventListener("resize", place);
    return () => {
      document.removeEventListener("pointerdown", outside, true);
      document.removeEventListener("focusin", outside, true);
      observer.disconnect();
      window.removeEventListener("resize", place);
    };
  }, [target]);
  function dismiss() {
    trigger.focus({ preventScroll: true });
    close();
  }
  async function copy(text: string) {
    try {
      await navigator.clipboard.writeText(text);
      report("已复制");
    } catch {
      report("复制失败，请手动选择");
    }
  }
  return (
    <div
      ref={ref}
      className="thread-menu tree-menu"
      popover="manual"
      role="group"
      aria-label={path}
      onToggle={(e) => {
        if (!e.currentTarget.matches(":popover-open")) close();
      }}
      onKeyDown={(e) => {
        if (e.key === "Escape") {
          e.preventDefault();
          e.stopPropagation();
          dismiss();
        }
        if (["ArrowDown", "ArrowUp"].includes(e.key)) {
          e.preventDefault();
          const rows = Array.from(e.currentTarget.querySelectorAll("button"));
          rows[
            (rows.indexOf(document.activeElement as HTMLButtonElement) +
              (e.key === "ArrowDown" ? 1 : -1) +
              rows.length) %
              rows.length
          ]?.focus();
        }
      }}
    >
      <small title={path}>{path}</small>
      {kind !== "dir" && (
        <button
          onClick={() => {
            dismiss();
            choose(path);
          }}
        >
          <FileText />
          {tr("打开文件")}
        </button>
      )}
      {insert && kind !== "preview" && (
        <button
          onClick={() => {
            dismiss();
            insert(path);
          }}
        >
          <AtSign />
          {tr("引用路径")}
        </button>
      )}
      <button onClick={() => copy(name)}>
        <Copy />
        {tr("复制名称")}
      </button>
      <button onClick={() => copy(path)}>
        <Copy />
        {tr("复制相对路径")}
      </button>
      {kind === "file" && (
        <button
          onClick={() => {
            dismiss();
            download();
          }}
        >
          <Download />
          {tr("下载文件")}
        </button>
      )}
      {notice && <small role="status">{tr(notice)}</small>}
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
  const { t: tr } = useLocale();
  const { active: path, tabs, select, close } = workspace;
  const [creating, create] = useState(false),
    [error, fail] = useIssue();
  const [selected, remember] = useState("");
  const [revision, refresh] = useState(0);
  const [target, menu] = useState<Target>();
  const [transfer, downloading] = useState(false);
  const [downloadIssue, reportDownload] = useIssue(cwd);
  const [creatingFile, waitForFile] = useState(false);
  async function download(item: string) {
    if (transfer) return;
    downloading(true);
    reportDownload();
    try {
      await downloadFile(cwd, item);
    } catch (e) {
      reportDownload(e);
    } finally {
      downloading(false);
    }
  }
  const tree = useRef<HTMLDivElement>(null);
  const scroll = useRef(0);
  function choose(next: string) {
    scroll.current = tree.current?.parentElement?.scrollTop ?? 0;
    remember(next);
    select(next);
  }
  function back() {
    select("");
    refresh((n) => n + 1);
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
                title={tr("关闭 ") + t.path}
                onClick={() => {
                  if (
                    !t.draft ||
                    t.draft.text === t.draft.base ||
                    confirm(tr("放弃未保存的编辑？"))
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
          <small>{tr("项目文件")}</small>
          <button onClick={() => create(true)}>{tr("新建文件")}</button>
        </div>
        {creating && (
          <form
            className="file-ops"
            onSubmit={async (e) => {
              e.preventDefault();
              if (creatingFile) return;
              waitForFile(true);
              const path = String(new FormData(e.currentTarget).get("path"));
              try {
                await post("files/edit", { op: "create", cwd, path });
                refresh((n) => n + 1);
                create(false);
                fail("");
                choose(path);
              } catch (e) {
                fail(e);
                if (e instanceof AppError && e.issue.recovery === "reconcile")
                  refresh((n) => n + 1);
              } finally {
                waitForFile(false);
              }
            }}
          >
            <input
              name="path"
              autoFocus
              required
              aria-label={tr("新文件相对路径")}
            />
            <button disabled={creatingFile}>{tr("创建")}</button>
            <button
              type="button"
              onClick={() => {
                create(false);
                fail("");
              }}
            >
              {tr("取消")}
            </button>
            <IssueView issue={error} />
          </form>
        )}
        {transfer && <small role="status">{tr("正在读取…")}</small>}
        <IssueView issue={downloadIssue} />
        {!path && target && (
          <TreeMenu
            key={target.path}
            target={target}
            choose={choose}
            insert={insert}
            close={() => menu(undefined)}
            download={() => download(target.path)}
          />
        )}
        <Directory
          menu={menu}
          revision={revision}
          enabled={!path}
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
