import { useLocale } from "./i18n";
import { useEffect, useState } from "react";
import { matchCommands, type AppCommand } from "./slash";
import { ChoiceMenu } from "./select";
import { post } from "./api";
import { usePickerLayout } from "./session-picker";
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
  cliLayout,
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
  cliLayout: boolean;
}) {
  const { t: tr } = useLocale();
  const layout = usePickerLayout(cliLayout);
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
      data-layout={layout}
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
          aria-label={tr("搜索对话与命令")}
          placeholder={tr("搜索对话或输入 > 查找命令")}
          value={query}
          onChange={(e) => {
            Q(e.target.value);
            C(undefined);
          }}
        />
      </label>
      {!commandMode && (
        <footer className="filters">
          <ChoiceMenu
            label={tr("搜索范围")}
            value={cwd}
            choices={[
              ["", tr("所有项目")],
              ...paths.map((p): [string, string] => [p, p]),
            ]}
            change={(value) => {
              D(value);
              C(undefined);
            }}
          />
          <ChoiceMenu
            label={tr("更新时间")}
            value={String(days)}
            choices={[
              ["0", tr("全部时间")],
              ["1", tr("近 24 小时")],
              ["7", tr("近 7 天")],
              ["30", tr("近 30 天")],
            ]}
            change={(value) => setDays(Number(value))}
          />
          <ChoiceMenu
            label={tr("状态筛选")}
            value={scope}
            choices={[
              ["all", tr("全部状态")],
              ["running", tr("执行中")],
              ["waiting", tr("待处理")],
              ["recent", tr("最近打开")],
              ["starred", tr("已收藏")],
            ]}
            change={setScope}
          />
          <button
            aria-pressed={archive}
            className={archive ? "active" : ""}
            onClick={() => {
              A(!archive);
              C(undefined);
            }}
          >
            {archive ? tr("已归档") : tr("最近对话")}
          </button>
        </footer>
      )}
      {((!query && !days && scope === "all" && !cwd && !archive) ||
        commandMode) && (
        <section className="commands">
          <small>{tr("快捷命令")}</small>
          {options.map((c) => (
            <button
              data-result
              key={c.name}
              title={"/" + c.name}
              onClick={() => c.run()}
            >
              <Command />
              {tr(c.label)}
            </button>
          ))}
          {!options.length && <small>{tr("没有匹配的命令")}</small>}
        </section>
      )}
      {!commandMode && (
        <>
          {visible.map((t) => (
            <button
              data-result
              className="finderThread"
              key={t.id}
              title={[t.name, t.preview, t.cwd].filter(Boolean).join("\n")}
              onClick={() => choose(t.cwd, t.id)}
            >
              <span>
                <Highlight
                  value={t.name || t.preview || "新对话"}
                  query={query}
                />
              </span>
              {layout === "comfortable" &&
                query.trim() &&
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
          {error ? (
            <div role="alert">{tr(error)}</div>
          ) : busy ? (
            <small role="status">{tr("搜索中…")}</small>
          ) : next ? (
            <button onClick={() => C(next)}>
              {tr("已匹配")} {visible.length} {tr("条 · 继续搜索")}
            </button>
          ) : (
            <small>
              {tr("已搜索完毕 ·")} {visible.length} {tr("条")}
            </small>
          )}
        </>
      )}
    </div>
  );
}
