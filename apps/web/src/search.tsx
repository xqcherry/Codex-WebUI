import { useEffect, useState } from "react";
import { post } from "./api";
import { Search, SquarePen, Settings } from "lucide-react";
type Hit = { id: string; cwd: string; name: string; preview: string };
export function Finder({
  paths,
  choose,
  settings,
  archived,
}: {
  paths: string[];
  choose: (path: string, id?: string) => void;
  settings: () => void;
  archived: boolean;
}) {
  const [query, Q] = useState(""),
    [cwd, D] = useState(""),
    [archive, A] = useState(archived),
    [hits, H] = useState<Hit[]>([]),
    [cursor, C] = useState<string>(),
    [next, N] = useState<string>(),
    [busy, B] = useState(false),
    [error, E] = useState("");
  useEffect(() => {
    const ctrl = new AbortController();
    B(true);
    E("");
    N(undefined);
    if (!cursor) H([]);
    const t = setTimeout(
      async () => {
        try {
          const page = await post(
            "list",
            { query, cwd: cwd || undefined, archived: archive, cursor },
            ctrl.signal,
          );
          if (ctrl.signal.aborted) return;
          H((old) => [
            ...old,
            ...page.items.filter((t: Hit) => !old.some((x) => x.id === t.id)),
          ]);
          N(page.nextCursor);
        } catch (e) {
          if (!ctrl.signal.aborted) E((e as Error).message);
        } finally {
          if (!ctrl.signal.aborted) B(false);
        }
      },
      cursor ? 0 : 180,
    );
    return () => {
      clearTimeout(t);
      ctrl.abort();
    };
  }, [query, cwd, archive, cursor]);
  return (
    <div className="finder">
      <label>
        <Search />
        <input
          autoFocus
          type="search"
          placeholder="搜索标题、预览或项目路径"
          value={query}
          onChange={(e) => {
            Q(e.target.value);
            C(undefined);
          }}
        />
      </label>
      <footer>
        <select
          aria-label="搜索范围"
          value={cwd}
          onChange={(e) => {
            D(e.target.value);
            C(undefined);
          }}
        >
          <option value="">所有项目</option>
          {paths.map((p) => (
            <option key={p}>{p}</option>
          ))}
        </select>
        <button
          className={archive ? "active" : ""}
          onClick={() => {
            A(!archive);
            C(undefined);
          }}
        >
          {archive ? "已归档" : "最近对话"}
        </button>
      </footer>
      {!query && (
        <footer>
          <button onClick={() => choose(cwd)}>
            <SquarePen />
            新对话
          </button>
          <button onClick={settings}>
            <Settings />
            设置
          </button>
        </footer>
      )}
      {hits.map((t) => (
        <button key={t.id} onClick={() => choose(t.cwd, t.id)}>
          <span>{t.name || t.preview || "新对话"}</span>
          <small>{t.cwd}</small>
        </button>
      ))}
      {error ||
        (busy ? (
          <small role="status">搜索中…</small>
        ) : next ? (
          <button onClick={() => C(next)}>已显示部分结果 · 继续搜索</button>
        ) : (
          <small>已搜索完毕 · {hits.length} 条</small>
        ))}
    </div>
  );
}
