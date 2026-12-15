import { useEffect, useState } from "react";
import { matchCommands, type AppCommand } from "./slash";
import { post } from "./api";
import { Search, Command } from "lucide-react";
type Hit = {
  updatedAt: string;
  id: string;
  cwd: string;
  name: string;
  preview: string;
};
function Highlight({ value, query }: { value: string; query: string }) {
  const term = query.trim();
  if (!term) return value;
  const escaped = term.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return value
    .split(new RegExp("(" + escaped + ")", "iu"))
    .map((part, i) => (i % 2 ? <mark key={i}>{part}</mark> : part));
}
export function Finder({
  initialQuery = "",
  paths,
  choose,
  commands,
  archived,
  recent,
  starred,
  running,
  waiting,
}: {
  initialQuery?: string;
  paths: string[];
  choose: (path: string, id?: string) => void;
  commands: AppCommand[];
  archived: boolean;
  recent: string[];
  starred: string[];
  running: string[];
  waiting: string[];
}) {
  const [query, Q] = useState(initialQuery),
    [cwd, D] = useState(""),
    [archive, A] = useState(archived),
    [hits, H] = useState<Hit[]>([]),
    [cursor, C] = useState<string>(),
    [next, N] = useState<string>(),
    [busy, B] = useState(false),
    [error, E] = useState("");
  const [days, setDays] = useState(0);
  const [scope, setScope] = useState("all");
  const groups: Record<string, string[]> = {
    recent,
    starred,
    running,
    waiting,
  };
  const visible = hits.filter(
    (t) =>
      (!days || Date.parse(t.updatedAt) >= Date.now() - days * 86400000) &&
      (scope === "all" || groups[scope].includes(t.id)),
  );
  if (scope === "recent")
    visible.sort((a, b) => recent.indexOf(a.id) - recent.indexOf(b.id));
  const commandMode = query.startsWith(">");
  const options = matchCommands(commands, query.replace(/^>\s*\/?/, ""));
  useEffect(() => {
    if (commandMode) {
      B(false);
      H([]);
      E("");
      N(undefined);
      return;
    }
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
  }, [query, cwd, archive, cursor, commandMode]);
  return (
    <div
      className="finder"
      onKeyDown={(e) => {
        if (
          e.nativeEvent.isComposing ||
          (e.target as HTMLElement).tagName === "SELECT"
        )
          return;
        const controls = Array.from(
          e.currentTarget.querySelectorAll<HTMLElement>(
            "input,button[data-result]",
          ),
        );
        const index = controls.indexOf(e.target as HTMLElement);
        if (index < 0) return;
        if (e.key === "Enter" && index === 0) {
          e.preventDefault();
          controls[1]?.click();
        }
        if (["ArrowUp", "ArrowDown"].includes(e.key)) {
          e.preventDefault();
          controls[
            (index + (e.key === "ArrowUp" ? -1 : 1) + controls.length) %
              controls.length
          ].focus();
        }
      }}
    >
      <label>
        <Search />
        <input
          autoFocus
          type="search"
          aria-label="搜索对话与命令"
          placeholder="搜索对话或输入 > 查找命令"
          value={query}
          onChange={(e) => {
            Q(e.target.value);
            C(undefined);
          }}
        />
      </label>
      {!commandMode && (
        <footer className="filters">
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
          <select
            aria-label="更新时间"
            value={days}
            onChange={(e) => setDays(Number(e.target.value))}
          >
            <option value="0">全部时间</option>
            <option value="1">近 24 小时</option>
            <option value="7">近 7 天</option>
            <option value="30">近 30 天</option>
          </select>
          <select
            aria-label="状态筛选"
            value={scope}
            onChange={(e) => setScope(e.target.value)}
          >
            <option value="all">全部状态</option>
            <option value="running">执行中</option>
            <option value="waiting">待处理</option>
            <option value="recent">最近打开</option>
            <option value="starred">已收藏</option>
          </select>
          <button
            aria-pressed={archive}
            className={archive ? "active" : ""}
            onClick={() => {
              A(!archive);
              C(undefined);
            }}
          >
            {archive ? "已归档" : "最近对话"}
          </button>
        </footer>
      )}
      {((!query && !days && scope === "all" && !cwd && !archive) ||
        commandMode) && (
        <section className="commands">
          <small>快捷命令</small>
          {options.map((c) => (
            <button
              data-result
              key={c.name}
              title={"/" + c.name}
              onClick={() => c.run()}
            >
              <Command />
              {c.label}
            </button>
          ))}
          {!options.length && <small>没有匹配的命令</small>}
        </section>
      )}
      {!commandMode && (
        <>
          {visible.map((t) => (
            <button data-result key={t.id} onClick={() => choose(t.cwd, t.id)}>
              <span>
                <Highlight
                  value={t.name || t.preview || "新对话"}
                  query={query}
                />
              </span>
              {query.trim() &&
                t.name &&
                t.preview
                  ?.toLowerCase()
                  .includes(query.trim().toLowerCase()) && (
                  <small>
                    <Highlight value={t.preview} query={query} />
                  </small>
                )}
              <small>
                <Highlight value={t.cwd} query={query} />
              </small>
            </button>
          ))}
          {error ||
            (busy ? (
              <small role="status">搜索中…</small>
            ) : next ? (
              <button onClick={() => C(next)}>
                已匹配 {visible.length} 条 · 继续搜索
              </button>
            ) : (
              <small>已搜索完毕 · {visible.length} 条</small>
            ))}
        </>
      )}
    </div>
  );
}
