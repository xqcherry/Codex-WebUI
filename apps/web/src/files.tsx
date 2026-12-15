import { Code, CopyButton } from "./code";
import { useState, useEffect, useRef } from "react";
import {
  Folder,
  FolderOpen,
  File,
  ChevronRight,
  RefreshCw,
  AtSign,
  ArrowLeft,
} from "lucide-react";
import { post } from "./api";

type Entry = { name: string; dir: boolean };
type FileData = {
  entries?: Entry[];
  text?: string;
  binary?: boolean;
  truncated?: boolean;
  error?: string;
};
function useFile(cwd: string, path: string, mode: "list" | "preview") {
  const [data, set] = useState<FileData>();
  const [seq, refresh] = useState(0);
  useEffect(() => {
    const ctrl = new AbortController();
    set(undefined);
    post("files", { cwd, path, mode }, ctrl.signal)
      .then((result) => {
        if (!ctrl.signal.aborted) set(result);
      })
      .catch((e) => {
        if (!ctrl.signal.aborted) set({ error: e.message });
      });
    return () => ctrl.abort();
  }, [cwd, path, mode, seq]);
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

export type Reference = (path: string) => void;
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
function Preview({
  cwd,
  path,
  insert,
  back,
}: {
  cwd: string;
  path: string;
  insert?: Reference;
  back: () => void;
}) {
  const { data, retry } = useFile(cwd, path, "preview");
  const button = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    button.current?.focus();
  }, []);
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
      {data?.truncated && <small>仅显示前 1 MiB</small>}
      {data?.text !== undefined && (
        <Code
          text={data.text}
          language={path.includes(".") ? path.split(".").pop()! : ""}
        />
      )}
    </section>
  );
}
export function Files({ cwd, insert }: { cwd: string; insert?: Reference }) {
  const [path, select] = useState("");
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
      <div ref={tree} hidden={!!path} className="file-tree">
        <div className="bar">
          <small>项目文件 · 只读</small>
          <button title="刷新文件树" onClick={() => refresh((n) => n + 1)}>
            <RefreshCw />
          </button>
        </div>
        <Directory
          key={revision}
          cwd={cwd}
          path=""
          choose={choose}
          selected={selected}
        />
      </div>
      {path && <Preview key={path} {...{ cwd, path, back, insert }} />}
    </>
  );
}
