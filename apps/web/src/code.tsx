import { useLocale } from "./i18n";
import { memo, useContext, useState, useEffect, useMemo, useRef } from "react";
import { SyntaxTheme } from "./syntax-theme-context";
import {
  Check,
  Copy,
  CircleAlert,
  WrapText,
  ListOrdered,
  ChevronUp,
  ChevronDown,
} from "lucide-react";
import type { highlight } from "./highlight";
import type { LineRange } from "./resource-link";
export function CopyButton({
  text,
  label = "复制",
  showLabel = false,
}: {
  text: string;
  label?: string;
  showLabel?: boolean;
}) {
  const { t: tr } = useLocale();
  const [notice, setNotice] = useState<"copied" | "failed">();
  useEffect(() => {
    if (!notice) return;
    const timer = setTimeout(() => setNotice(undefined), 2200);
    return () => clearTimeout(timer);
  }, [notice]);
  async function copy() {
    try {
      await navigator.clipboard.writeText(text);
      setNotice("copied");
    } catch {
      setNotice("failed");
    }
  }
  return (
    <button
      type="button"
      className="copy"
      title={tr(label)}
      aria-label={tr(label)}
      onClick={copy}
    >
      {notice === "copied" ? <Check /> : notice ? <CircleAlert /> : <Copy />}
      {showLabel && !notice && <span className="copy-label">{tr(label)}</span>}
      <span role="status">
        {notice === "copied"
          ? tr("已复制")
          : notice && tr("复制失败，请手动选择")}
      </span>
    </button>
  );
}

export function UserMessageActions({ text }: { text: string }) {
  return text ? (
    <div className="user-actions">
      <CopyButton text={text} label="复制消息" />
    </div>
  ) : null;
}

type Highlighted = {
  text: string;
  language: string;
  paletteId?: string;
  rows: NonNullable<Awaited<ReturnType<typeof highlight>>>;
};

// Shared across the live → history handoff and virtualized row remounts.
// Keep only bounded, in-memory snapshots; never use tokens for changed text.
const snapshots: Highlighted[] = [];
function remember(result: Highlighted) {
  snapshots.unshift(result);
  let chars = 0;
  const end = snapshots.findIndex(
    (entry, index) => index >= 64 || (chars += entry.text.length) > 400_000,
  );
  if (end !== -1) snapshots.length = end;
}

// An unfinished final line can grow between passes. Paint its unchanged
// prefix with the existing tokens and the new suffix as plain text.
function reusePrefix(previous: string, text: string) {
  if (previous === text) return { count: Infinity, suffix: "" };
  let count = 0;
  let i = 0;
  while (i < previous.length && previous[i] === text[i]) {
    if (previous[i++] === "\n") count++;
  }
  if (i === previous.length && i && previous[i - 1] !== "\n") {
    const end = text.indexOf("\n", i);
    return {
      count: count + 1,
      suffix: text.slice(i, end < 0 ? undefined : end),
    };
  }
  if (i === text.length && previous[i] === "\n") count++;
  return { count, suffix: "" };
}

export const Code = memo(function Code({
  text,
  language,
  focusLines,
  firstLine = 1,
}: {
  text: string;
  language: string;
  focusLines?: LineRange;
  firstLine?: number;
}) {
  const { t: tr } = useLocale();
  const syntax = useContext(SyntaxTheme);
  const paletteId = syntax?.fingerprint;
  const [wrapped, wrap] = useState(false);
  const pre = useRef<HTMLPreElement>(null);
  const [numbered, number] = useState(true);
  const lines = useMemo(
    () => (text.length <= 200000 ? text.split("\n", 5001) : []),
    [text],
  );
  const canNumber = lines.length > 0 && lines.length <= 5000;
  const [collapsed, fold] = useState(false);
  const enabled = !collapsed && canNumber && !!language && text.length <= 80000;
  const [last, update] = useState<Highlighted>();
  const nextStart = useRef(0);
  const snapshot = useMemo(() => {
    if (!enabled) return;
    const compatible = (entry: Highlighted) =>
      entry.language === language && entry.paletteId === paletteId;
    const exact = snapshots.find(
      (entry) => compatible(entry) && entry.text === text,
    );
    if (exact) return exact;
    if (last && compatible(last)) return last;
    // A final delta can arrive immediately before the history remount.
    return snapshots.find(
      (entry) => compatible(entry) && text.startsWith(entry.text),
    );
  }, [enabled, language, paletteId, text, last]);
  const { count: keep, suffix } = useMemo(
    () =>
      snapshot ? reusePrefix(snapshot.text, text) : { count: 0, suffix: "" },
    [snapshot, text],
  );
  const complete = snapshot?.text === text;
  useEffect(() => {
    if (!focusLines) return;
    if (collapsed) return;
    pre.current?.querySelector("[data-linked-line]")?.scrollIntoView({
      block: "nearest",
      inline: "nearest",
    });
  }, [focusLines, collapsed]);
  function marker(i: number) {
    const n = i + firstLine;
    return focusLines && n >= focusLines.start && n <= focusLines.end
      ? n
      : undefined;
  }
  useEffect(() => {
    if (!enabled || complete) return;
    let active = true;
    // Rate-limit starts, not arrivals: continuous deltas must not starve highlighting.
    const timer = setTimeout(
      async () => {
        nextStart.current = performance.now() + 80;
        try {
          const { highlight } = await import("./highlight");
          if (!active) return;
          const rows = await highlight(text, language.toLowerCase(), syntax);
          if (!active || !rows) return;
          const result = { text, language, rows, paletteId };
          remember(result);
          update(result);
        } catch {
          // Text remains visible even if the language module fails to load.
        }
      },
      Math.max(0, nextStart.current - performance.now()),
    );
    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, [enabled, complete, text, language, paletteId, syntax]);
  const background =
    syntax?.name === null
      ? "light-dark(" + syntax.light.bg + "," + syntax.dark.bg + ")"
      : (syntax?.palette.bg ?? undefined);
  const foreground =
    syntax?.name === null
      ? "light-dark(" + syntax.light.fg + "," + syntax.dark.fg + ")"
      : (syntax?.palette.fg ?? undefined);
  return (
    <div
      className="source"
      data-syntax-theme={syntax?.name ?? (syntax ? "adaptive" : undefined)}
    >
      <div>
        <small>{language || tr("文本")}</small>
        {!collapsed && (
          <>
            {canNumber && (
              <button
                title={tr("行号")}
                aria-pressed={numbered}
                onClick={() => number((v) => !v)}
              >
                <ListOrdered />
              </button>
            )}
            <button
              title={tr("代码自动换行")}
              aria-pressed={wrapped}
              onClick={() => wrap((v) => !v)}
            >
              <WrapText />
            </button>
          </>
        )}
        <button aria-expanded={!collapsed} onClick={() => fold(!collapsed)}>
          {collapsed ? tr("展开") : tr("收起")}
        </button>
        <CopyButton text={text} label={tr("复制代码")} />
      </div>
      <pre
        ref={pre}
        style={{
          counterReset: "line " + (firstLine - 1),
          backgroundColor: background,
          color: foreground,
          ...(syntax ? { filter: "none" } : {}),
        }}
        hidden={collapsed}
        className={
          (wrapped ? "wrapped " : "") +
          (numbered && canNumber ? "numbered" : "")
        }
      >
        {!collapsed &&
          (canNumber
            ? lines.map((line, i) => (
                <CodeLine
                  key={i}
                  text={line}
                  marker={marker(i)}
                  suffix={i === keep - 1 ? suffix : ""}
                  tokens={i < keep ? snapshot?.rows[i] : undefined}
                  syntax={!!syntax}
                />
              ))
            : text)}
      </pre>
    </div>
  );
});

const CodeLine = memo(function CodeLine({
  text,
  marker,
  suffix,
  tokens,
  syntax,
}: {
  text: string;
  marker?: number;
  suffix: string;
  tokens?: Highlighted["rows"][number];
  syntax: boolean;
}) {
  return (
    <div className="code-line" data-linked-line={marker}>
      {tokens?.length
        ? tokens.map((t, j) => (
            <span
              key={j}
              style={{
                color: t.htmlStyle?.["--shiki-dark"]
                  ? "light-dark(" +
                    t.htmlStyle.color +
                    "," +
                    t.htmlStyle["--shiki-dark"] +
                    ")"
                  : t.color,
                ...(syntax && t.fontStyle !== undefined && t.fontStyle >= 0
                  ? {
                      fontStyle: t.fontStyle & 1 ? "italic" : undefined,
                      textDecoration: t.fontStyle & 4 ? "underline" : undefined,
                    }
                  : {}),
              }}
            >
              {t.content}
            </span>
          ))
        : text || " "}
      {tokens?.length ? suffix : null}
    </div>
  );
});

function parsePatch(text: string, split: boolean) {
  let old = 1,
    next = 1,
    plus = 0,
    minus = 0,
    hunks = 0;
  let inHunk = !text.startsWith("diff --git") && !text.startsWith("--- ");
  const lines = text.replace(/\n$/, "").split("\n", 10001);
  if (lines.length > 10000) return null;
  let consumed = -1;
  const rows = lines.map((line, i) => {
    if (i <= consumed) return null;
    if (line.startsWith("diff --git ")) inHunk = false;
    const match = line.match(/^@@ -(\d+)(?:,\d+)? \+(\d+)/);
    if (match) {
      old = Number(match[1]);
      next = Number(match[2]);
      inHunk = true;
      hunks++;
      return (
        <div key={i} className="hunk">
          {line}
        </div>
      );
    }
    if (!inHunk) {
      if (line.startsWith("+++ "))
        return (
          <div className="filename" key={i}>
            {line.slice(4).replace(/^b\//, "")}
          </div>
        );
      if (/^(diff --git |index |--- )/.test(line)) return null;
      return <div key={i}>{line}</div>;
    }
    if (line.startsWith("\\ "))
      return (
        <div className="no-newline" key={i}>
          {line}
        </div>
      );
    const added = line.startsWith("+"),
      removed = line.startsWith("-");
    if (split) {
      const left: string[] = [],
        right: string[] = [];
      if (added || removed) {
        let j = i;
        while (lines[j]?.startsWith("-")) left.push(lines[j++]);
        while (lines[j]?.startsWith("+")) right.push(lines[j++]);
        consumed = j - 1;
        minus += left.length;
        plus += right.length;
      } else {
        left.push(line);
        right.push(line);
      }
      return Array.from(
        { length: Math.max(left.length, right.length) },
        (_, k) => (
          <div className="diff-pair" key={i + ":" + k}>
            <span className={left[k]?.startsWith("-") ? "minus" : ""}>
              <i>{k < left.length ? old++ : ""}</i>
              {left[k]}
            </span>
            <span className={right[k]?.startsWith("+") ? "plus" : ""}>
              <i>{k < right.length ? next++ : ""}</i>
              {right[k]}
            </span>
          </div>
        ),
      );
    }
    if (added) plus++;
    if (removed) minus++;
    return (
      <div key={i} className={added ? "plus" : removed ? "minus" : ""}>
        <i>{added ? "" : old++}</i>
        <i>{removed ? "" : next++}</i>
        <span>{line}</span>
      </div>
    );
  });
  return { rows, hunks, plus, minus };
}
export function Diff({
  text,
  hunkAction,
}: {
  text: string;
  hunkAction?: { label: string; busy: boolean; apply: (index: number) => void };
}) {
  const { t: tr, locale } = useLocale();
  const [split, columns] = useState(false);
  const patch = useMemo(() => parsePatch(text, split), [text, split]);
  const [wrapped, wrap] = useState(false);
  const [index, pick] = useState(-1);
  const pre = useRef<HTMLPreElement>(null);
  useEffect(() => pick(-1), [text]);
  function move(direction: number) {
    const box = pre.current;
    if (!box) return;
    const marks = box.querySelectorAll<HTMLElement>(".hunk");
    if (!marks.length) return;
    const at =
      index === -1
        ? direction > 0
          ? 0
          : marks.length - 1
        : (index + direction + marks.length) % marks.length;
    pick(at);
    marks[at].scrollIntoView({ block: "nearest", inline: "nearest" });
    box.scrollTop +=
      marks[at].getBoundingClientRect().top -
      box.getBoundingClientRect().top -
      1;
    box.scrollLeft = 0;
  }
  return (
    <section className="diff-view">
      <div className="diff-tools">
        {patch && (
          <small aria-label={tr("行数变化")}>
            <b>+{patch.plus}</b>
            <b>−{patch.minus}</b>
          </small>
        )}
        {patch && patch.hunks > 1 && (
          <>
            <button title={tr("上一个差异块")} onClick={() => move(-1)}>
              <ChevronUp />
            </button>
            <small role="status">
              {index < 0 ? "–" : index + 1}/{patch.hunks}
            </small>
            <button title={tr("下一个差异块")} onClick={() => move(1)}>
              <ChevronDown />
            </button>
          </>
        )}
        {patch && (
          <button
            title={tr("双栏差异")}
            aria-pressed={split}
            onClick={() => columns(!split)}
          >
            {split ? tr("单栏") : tr("双栏")}
          </button>
        )}
        <button
          title={tr("差异自动换行")}
          aria-pressed={wrapped}
          onClick={() => wrap((v) => !v)}
        >
          <WrapText />
        </button>
        <CopyButton text={text} label={tr("复制差异")} />
      </div>
      {hunkAction && patch && patch.hunks > 0 && (
        <button
          disabled={hunkAction.busy || (index < 0 && patch.hunks > 1)}
          onClick={() => hunkAction.apply(Math.max(index, 0))}
        >
          {index < 0 && patch.hunks > 1
            ? tr("请用箭头选择差异块")
            : locale === "en"
              ? hunkAction.label + " hunk " + (Math.max(0, index) + 1)
              : hunkAction.label + "第 " + (Math.max(0, index) + 1) + " 块"}
        </button>
      )}
      <pre
        ref={pre}
        className={
          "patch" + (split ? " side-by-side" : "") + (wrapped ? " wrapped" : "")
        }
      >
        {patch ? patch.rows : text}
      </pre>
    </section>
  );
}
