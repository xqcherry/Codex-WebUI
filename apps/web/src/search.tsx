import { AppError } from "./issue";
import { IssueView, useIssue } from "./issue-view";
import { PlanIcon, type PlanRole } from "./plan-role";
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
  planRole?: PlanRole;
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
    [error, E, recovered] = useIssue();
  const [days, setDays] = useState(0);
  const [scope, setScope] = useState("all");
  const [sortKey, setSort] = useState<"updated_at" | "created_at">(
    "updated_at",
  );
  const sort = scope === "recent" ? "updated_at" : sortKey;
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
  const [expanded, expand] = useState(false);
  const options = matchCommands(
    commands.filter((c) => c.available !== false),
    query.replace(/^>\s*\/?/, ""),
  );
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
          const read = (after?: string) =>
            post(
              "list",
              {
                query,
                cwd: cwd || undefined,
                archived: archive,
                sortKey: sort,
                cursor: after,
              },
              ctrl.signal,
              E,
            );
          let page,
            append = !!cursor;
          try {
            page = await read(cursor);
          } catch (error) {
            // An expired cursor is invalidated once, not retried forever.
            if (
              !(error instanceof AppError) ||
              error.issue.code !== "thread.listChanged"
            )
              throw error;
            append = false;
            page = await read();
          }
          if (ctrl.signal.aborted) return;
          H((old) =>
            append
              ? [
                  ...old,
                  ...page.items.filter(
                    (t: Hit) => !old.some((x) => x.id === t.id),
                  ),
                ]
              : page.items,
          );
          N(page.nextCursor);
        } catch (e) {
          if (!ctrl.signal.aborted) E(e);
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
  }, [query, cwd, archive, cursor, commandMode, sort, recovered]);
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
            expand(false);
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
            change={(value) => {
              if ((scope === "recent") !== (value === "recent")) C(undefined);
              setScope(value);
            }}
          />
          <ChoiceMenu
            label={tr("对话排序")}
            value={scope === "recent" ? "recent" : sortKey}
            disabled={scope === "recent"}
            choices={
              scope === "recent"
                ? [["recent", tr("按最近打开排序")]]
                : [
                    ["updated_at", tr("按更新时间排序")],
                    ["created_at", tr("按创建时间排序")],
                  ]
            }
            change={(value) => {
              if (
                (value === "updated_at" || value === "created_at") &&
                value !== sortKey
              ) {
                C(undefined);
                setSort(value);
              }
            }}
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
      {commandMode && (
        <section className="commands">
          <small>{tr("快捷命令")}</small>
          {(expanded ? options : options.slice(0, 6)).map((c) => (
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
          {options.length > 6 && (
            <button onClick={() => expand(!expanded)} aria-expanded={expanded}>
              {expanded
                ? tr("收起")
                : tr("显示全部命令") + " (" + options.length + ")"}
            </button>
          )}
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
                {layout === "comfortable" && t.updatedAt && (
                  <time dateTime={t.updatedAt}>
                    {new Date(t.updatedAt).toLocaleDateString()}
                  </time>
                )}
                <PlanIcon role={t.planRole} />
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
            <IssueView issue={error} />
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
