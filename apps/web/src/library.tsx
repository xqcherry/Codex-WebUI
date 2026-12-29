import { AppError } from "./issue";
import { IssueView, useIssue } from "./issue-view";
import { ToolEmpty, ToolSearch } from "./tool-panel";
import { useLocale } from "./i18n";
import { useEffect, useMemo, useRef, useState } from "react";
import {
  Download,
  Copy,
  ArrowUpRight,
  ArrowUp,
  ArrowDown,
  FileText,
  ListChecks,
  Bug,
  FileCode2,
  TestTube2,
} from "lucide-react";
import { post } from "./api";
import type { Turn } from "./timeline";

type Page = {
  thread: { id: string };
  turns: Turn[];
  nextCursor?: string | null;
};
type Entry = { key: string; author: "我" | "计划" | "Codex"; text: string };
function messages(turns: Turn[]) {
  const entries: Entry[] = [];
  for (const turn of turns) {
    for (const item of turn.items) {
      const user = item.type === "userMessage";
      if (!user && item.type !== "agentMessage" && item.type !== "plan")
        continue;
      const text = user
        ? (item.content ?? [])
            .map((part) =>
              part.type === "text" || (!part.type && part.text)
                ? part.text?.startsWith('\n附件 "')
                  ? "[文本附件]"
                  : part.text
                : "[附件]",
            )
            .join("\n")
        : item.text;
      if (!text?.trim()) continue;
      entries.push({
        key: turn.id + ":" + item.id,
        author: user ? "我" : item.type === "plan" ? "计划" : "Codex",
        text,
      });
    }
  }
  return entries;
}

// Read only via the normal per-thread authorization route. Refuse an ambiguous
// snapshot rather than silently exporting a truncated or duplicated history.
async function collect(
  threadId: string,
  signal: AbortSignal,
  progress: (n: number) => void,
) {
  const cursors = new Set<string>();
  const seen = new Set<string>();
  const pages: Turn[][] = [];
  let cursor: string | undefined;
  do {
    const page: Page = await post("history", { threadId, cursor }, signal);
    if (page.thread?.id !== threadId || !Array.isArray(page.turns))
      throw new AppError("thread.historyChanged");
    for (const turn of page.turns) {
      if (!turn.id || seen.has(turn.id))
        throw new AppError("thread.exportDuplicate");
      seen.add(turn.id);
    }
    pages.push(page.turns);
    progress(seen.size);
    if (page.nextCursor == null) break;
    cursor = page.nextCursor;
    if (typeof cursor !== "string" || !cursor || cursors.has(cursor))
      throw new AppError("thread.exportCursor");
    cursors.add(cursor);
  } while (!signal.aborted);
  signal.throwIfAborted();
  return pages.reverse().flat();
}

function transcript(entries: Entry[]) {
  if (!entries.length) throw new AppError("thread.exportEmpty");
  const roles: Record<Entry["author"], string> = {
    我: "User",
    计划: "Plan",
    Codex: "Assistant",
  };
  return (
    "# Codex conversation\n\n" +
    entries
      .map((x) => "## " + roles[x.author] + "\n\n" + x.text + "\n")
      .join("\n")
  );
}

function markdownName(source: string) {
  const trimmed = source.trim();
  if (
    !trimmed ||
    trimmed === "." ||
    trimmed === ".." ||
    /[/\\<>:"|?*\u0000-\u001f\u007f]/.test(trimmed) ||
    new TextEncoder().encode(trimmed).length > 200
  )
    throw new AppError("thread.exportName");
  return /\.md$/i.test(trimmed) ? trimmed : trimmed + ".md";
}

function save(md: string, filename: string) {
  const link = document.createElement("a");
  link.href = URL.createObjectURL(
    new Blob([md], { type: "text/markdown;charset=utf-8" }),
  );
  link.download = filename;
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 1000);
}

export function Library({
  history,
  threadId,
  exporting,
  active,
  go,
  close,
}: {
  history: Page;
  threadId: string;
  exporting: boolean;
  active?: string;
  go: (key: string, all?: Turn[]) => void;
  close: () => void;
}) {
  const { t: tr } = useLocale();
  const [query, setQuery] = useState("");
  const [limit, setLimit] = useState(40);
  const [all, setAll] = useState<Turn[]>();
  const [progress, setProgress] = useState<number>();
  const [error, setError] = useIssue();
  const [filename, setFilename] = useState("codex-session-" + threadId + ".md");
  const [prepared, setPrepared] = useState<string>();
  const [notice, setNotice] = useState("");
  const abort = useRef<AbortController | null>(null);
  useEffect(() => () => abort.current?.abort(), []);
  const entries = useMemo(
    () =>
      messages(
        (all ?? history.turns ?? []).filter((t) => t.id !== active),
      ).reverse(),
    [all, history.turns, active],
  );
  const needle = query.trim().toLowerCase();
  const matches = useMemo(
    () =>
      needle
        ? entries.filter((e) => e.text.toLowerCase().includes(needle))
        : entries,
    [entries, needle],
  );
  const [index, highlight] = useState(0);
  const results = useRef<HTMLDivElement>(null);
  const current = Math.min(index, Math.max(0, matches.length - 1));
  function move(delta: number) {
    if (!matches.length) return;
    const next = (current + delta + matches.length) % matches.length;
    highlight(next);
    setLimit((old) => Math.max(old, next + 1));
    requestAnimationFrame(() =>
      results.current
        ?.querySelector('[aria-current="true"]')
        ?.scrollIntoView({ block: "nearest" }),
    );
  }
  async function copyMarkdown(md: string, signal?: AbortSignal) {
    try {
      await navigator.clipboard.writeText(md);
      if (!signal?.aborted) {
        setPrepared(undefined);
        setNotice("已复制 Markdown");
      }
    } catch {
      if (!signal?.aborted) {
        setPrepared(md);
        setError("复制失败，可重试或手动选择已准备的 Markdown");
      }
    }
  }
  async function load(target: "download" | "clipboard" | "search") {
    if (abort.current) return;
    const ctrl = new AbortController();
    abort.current = ctrl;
    setError("");
    setNotice("");
    setPrepared(undefined);
    setProgress(0);
    try {
      const name = target === "download" ? markdownName(filename) : undefined;
      const rows = await collect(threadId, ctrl.signal, setProgress);
      ctrl.signal.throwIfAborted();
      if (exporting) {
        if (rows.some((t) => t.status === "inProgress"))
          throw new AppError("thread.exportBusy");
        const md = transcript(messages(rows));
        if (name) {
          save(md, name);
          close();
        } else await copyMarkdown(md, ctrl.signal);
      } else setAll(rows);
    } catch (e) {
      if (!ctrl.signal.aborted) setError(e);
    } finally {
      if (!ctrl.signal.aborted) setProgress(undefined);
      abort.current = null;
    }
  }
  const more = !all && !!history.nextCursor;
  return (
    <div className="library">
      {exporting ? (
        <>
          <div className="export-summary">
            <FileText />
            <b>Markdown</b>
          </div>
          <p>
            {tr(
              "导出全部已保存轮次中的提问、回复和计划。图片和可识别的附件用占位符表示，不导出工具记录、审批或草稿。已合并到正文中的附件和敏感信息可能被保留，请妥善保存",
            )}
          </p>
          <label>
            {tr("Markdown 文件名")}
            <input
              aria-label={tr("Markdown 文件名")}
              autoFocus
              value={filename}
              disabled={progress !== undefined}
              onChange={(event) => setFilename(event.currentTarget.value)}
            />
          </label>
        </>
      ) : (
        <>
          <div className="find-controls">
            <ToolSearch
              autoFocus
              aria-label={tr("查找对话正文")}
              placeholder={tr("搜索提问、回复和计划")}
              value={query}
              change={(v) => {
                setQuery(v);
                highlight(0);
                setLimit(40);
                if (results.current) results.current.scrollTop = 0;
              }}
              onKeyDown={(e) => {
                if (e.nativeEvent.isComposing || progress !== undefined) return;
                if (e.key === "ArrowUp" || e.key === "ArrowDown") {
                  e.preventDefault();
                  move(e.key === "ArrowUp" ? -1 : 1);
                }
                if (e.key === "Enter" && matches[current]) {
                  e.preventDefault();
                  go(matches[current].key, all);
                }
              }}
            />
            <small>
              {matches.length ? current + 1 : 0}/{matches.length}
            </small>
            <button
              aria-label={tr("上一处")}
              title={tr("上一处")}
              disabled={!matches.length}
              onClick={() => move(-1)}
            >
              <ArrowUp />
            </button>
            <button
              aria-label={tr("下一处")}
              title={tr("下一处")}
              disabled={!matches.length}
              onClick={() => move(1)}
            >
              <ArrowDown />
            </button>
          </div>
          <small role="status">
            {more ? tr("已加载部分") : tr("已保存消息")} · {matches.length}{" "}
            {tr("条")} {active ? tr(" · 不含正在生成的轮次") : ""}
          </small>
        </>
      )}
      <IssueView issue={error} />
      {notice && <p role="status">{tr(notice)}</p>}
      {progress !== undefined ? (
        <footer>
          <small role="status">
            {tr("已读取")} {progress} {tr("轮…")}
          </small>
          <button onClick={close}>{tr("取消")}</button>
        </footer>
      ) : exporting ? (
        <>
          <div className="tool-footer">
            <button className="solid" onClick={() => void load("download")}>
              <Download />
              {tr("下载 Markdown")}
            </button>
            <button onClick={() => void load("clipboard")}>
              <Copy />
              {tr("复制 Markdown")}
            </button>
          </div>
          {prepared && (
            <>
              <label>
                {tr("已准备的 Markdown")}
                <textarea
                  aria-label={tr("已准备的 Markdown")}
                  readOnly
                  value={prepared}
                />
              </label>
              <button
                onClick={() => {
                  setError("");
                  void copyMarkdown(prepared);
                }}
              >
                {tr("重新复制")}
              </button>
            </>
          )}
        </>
      ) : more ? (
        <button className="scan" onClick={() => void load("search")}>
          {tr("读取全部历史并搜索")}
        </button>
      ) : null}
      {!exporting && (
        <div className="tool-body" ref={results}>
          {!matches.length && <ToolEmpty title={tr("没有匹配的消息")} />}
          {matches.slice(0, limit).map((e, n) => {
            const i = needle ? e.text.toLowerCase().indexOf(needle) : 0;
            return (
              <button
                className="entry"
                aria-current={current === n ? "true" : undefined}
                disabled={progress !== undefined}
                key={e.key}
                onClick={() => go(e.key, all)}
              >
                <small>{tr(e.author)}</small>
                <span>
                  {i > 22 ? "…" : ""}
                  {e.text.slice(Math.max(0, i - 22), i)}
                  {needle && <mark>{e.text.slice(i, i + needle.length)}</mark>}
                  {e.text.slice(i + needle.length, i + needle.length + 100)}
                </span>
                <ArrowUpRight />
              </button>
            );
          })}
          {matches.length > limit && (
            <button onClick={() => setLimit((n) => n + 40)}>
              {tr("显示更多结果")}
            </button>
          )}
        </div>
      )}
    </div>
  );
}

export function Templates({ insert }: { insert: (text: string) => void }) {
  const { t: tr } = useLocale();
  return (
    <section className="templates">
      <small>{tr("插入到光标处，可编辑后再发送")}</small>
      {(
        [
          [
            ListChecks,
            tr("制定计划"),
            tr(
              "请先阅读相关实现，梳理目标、约束和验收条件，给出分步计划，暂不修改文件。任务：",
            ),
          ],
          [
            FileCode2,
            tr("审查变更"),
            tr(
              "请审查当前代码变更，按严重程度列出具体问题、影响和对应文件位置，并指出缺失的测试。",
            ),
          ],
          [
            Bug,
            tr("定位故障"),
            tr(
              "请先复现问题，再分析根因，给出最小修复方案及回归验证步骤。问题现象：",
            ),
          ],
          [
            TestTube2,
            tr("补齐测试"),
            tr(
              "请使用项目现有测试框架，为以下功能补充正常路径、边界条件和错误处理测试，并运行验证：",
            ),
          ],
          [
            FileText,
            tr("整理说明"),
            tr(
              "请依据实际实现更新使用说明，包含前置条件、示例、常见错误及验证方法。主题：",
            ),
          ],
        ] as const
      ).map(([Icon, label, text]) => (
        <button key={label} onClick={() => insert(text)}>
          <Icon />
          <div>
            <b>{tr(label)}</b>
            <p>{text}</p>
          </div>
        </button>
      ))}
    </section>
  );
}
