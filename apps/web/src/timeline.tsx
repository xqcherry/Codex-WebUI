import { useLocale } from "./i18n";
import { grouped } from "./tool-groups";
import { memo, useLayoutEffect, useMemo, useRef, type RefObject } from "react";
import { useVirtualizer, type VirtualItem } from "@tanstack/react-virtual";
import { Item } from "./messages";
import type { AppIssue } from "./issue";
import { IssueView, IssueBoundary } from "./issue-view";
import { historyIssue } from "./execution";

export type Turn = {
  chat?: { version: 1; visuals: boolean };
  id: string;
  status: string;
  items: Array<{
    id: string;
    type: string;
    clientId?: string | null;
    phase?: string | null;
    summary?: string[];
    review?: string;
    text?: string;
    content?: Array<{ type?: string; text?: string }>;
  }>;
  error?: AppIssue;
};
type Row = {
  chat?: Turn["chat"];
  key: string;
  item?: Turn["items"][number];
  forkTurnId?: string;
  partial?: boolean;
  openPlanPreview?: () => void;
  notice?: AppIssue;
};
export type Reading = { top: number; first?: string; sizes?: VirtualItem[] };
export type Anchor = { key: string; offset: number };
export function captureAnchor(el: HTMLDivElement | null) {
  if (!el) return;
  const { top, bottom } = el.getBoundingClientRect();
  for (const row of el.querySelectorAll<HTMLElement>("[data-row]")) {
    const box = (row.firstElementChild ?? row).getBoundingClientRect();
    if (box.bottom > top && box.top < bottom)
      return { key: row.dataset.row!, offset: box.top - top };
  }
}
type View = {
  anchor: RefObject<Anchor | undefined>;
  seek?: { key: string };
  reading: RefObject<Reading | undefined>;
  snapshot: RefObject<(() => VirtualItem[]) | undefined>;
  scroll: RefObject<HTMLDivElement | null>;
  follow: RefObject<boolean>;
};
const RowContent = memo(function RowContent({ row }: { row: Row }) {
  return row.notice ? (
    <IssueView issue={row.notice} className="turn-issue" />
  ) : (
    <IssueBoundary>
      <Item
        item={row.item}
        chat={row.chat}
        forkTurnId={row.forkTurnId}
        partial={row.partial}
        openPlanPreview={row.openPlanPreview}
      />
    </IssueBoundary>
  );
});
function LongHistory({
  rows,
  scroll,
  follow,
  reading,
  snapshot,
  anchor,
  seek,
}: { rows: Row[] } & View) {
  const { t: tr } = useLocale();
  const list = useRef<HTMLDivElement>(null);
  const virtual = useVirtualizer({
    initialMeasurementsCache: reading.current?.sizes,
    initialOffset: reading.current?.top ?? 0,
    count: rows.length,
    getScrollElement: () => scroll.current,
    getItemKey: (i) => rows[i].key,
    estimateSize: (i) =>
      rows[i].item?.type === "agentMessage"
        ? 170
        : rows[i].item?.type === "userMessage"
          ? 90
          : 38,
    overscan: 10,
  });
  useLayoutEffect(() => {
    snapshot.current = () => virtual.takeSnapshot();
    return () => {
      snapshot.current = undefined;
    };
  }, [virtual, snapshot]);
  useLayoutEffect(() => {
    const target = anchor.current;
    if (!target || !list.current || !scroll.current) return;
    const index = rows.findIndex((r) => r.key === target.key);
    if (index < 0) return;
    const start = virtual.getOffsetForIndex(index, "start")?.[0];
    if (start !== undefined)
      scroll.current.scrollTop =
        list.current.getBoundingClientRect().top -
        scroll.current.getBoundingClientRect().top +
        scroll.current.scrollTop +
        start -
        target.offset;
  }, [rows, anchor, scroll, virtual]);
  const total = virtual.getTotalSize();
  const visited = useRef<typeof seek>(undefined);
  useLayoutEffect(() => {
    if (!seek || visited.current === seek) return;
    const index = rows.findIndex((row) => row.key === seek.key);
    if (index < 0) return;
    visited.current = seek;
    virtual.scrollToIndex(index, { align: "center" });
  }, [seek, rows, virtual]);
  // Virtual sizes are refined after Markdown and highlighted blocks mount.
  useLayoutEffect(() => {
    const el = scroll.current;
    if (follow.current && el) el.scrollTop = el.scrollHeight;
  }, [total, scroll, follow]);
  return (
    <div
      ref={list}
      role="list"
      aria-label={tr("对话历史")}
      style={{ height: total, position: "relative" }}
    >
      {virtual.getVirtualItems().map((row) => (
        <div
          key={row.key}
          data-row={row.key}
          data-index={row.index}
          role="listitem"
          className={rows[row.index].key === seek?.key ? "located" : undefined}
          aria-posinset={row.index + 1}
          aria-setsize={rows.length}
          ref={virtual.measureElement}
          style={{
            position: "absolute",
            top: 0,
            left: 0,
            width: "100%",
            display: "flow-root",
            transform: "translateY(" + row.start + "px)",
          }}
        >
          <RowContent row={rows[row.index]} />
        </div>
      ))}
    </div>
  );
}
export const Timeline = memo(function Timeline({
  turns,
  planKey,
  openPlanPreview,
  enhanced,
  partials,
  active,
  scroll,
  follow,
  reading,
  snapshot,
  anchor,
  seek,
}: {
  turns?: Turn[];
  planKey?: string;
  openPlanPreview?: () => void;
  enhanced?: boolean;
  partials?: Record<string, { id: string; text: string }>;
  active?: string;
} & View) {
  const rows = useMemo(() => {
    const result: Row[] = [];
    for (const t of turns ?? []) {
      if (t.id === active) continue;
      const chat = enhanced ? t.chat : undefined;
      const finalReply =
        t.status === "completed"
          ? t.items.findLast(
              (i) => i.type === "agentMessage" || i.type === "plan",
            )
          : undefined;
      for (const item of grouped(t.items, undefined, !!chat)) {
        if (item.type === "reasoning" && !item.summary?.length) continue;
        const key = t.id + ":" + item.id;
        result.push({
          key,
          item,
          chat,
          forkTurnId:
            item === finalReply &&
            item.type === "agentMessage" &&
            (item.phase == null || item.phase === "final_answer") &&
            item.text?.trim()
              ? t.id
              : undefined,
          openPlanPreview: key === planKey ? openPlanPreview : undefined,
        });
      }
      const fragment = partials?.[t.id];
      if (
        fragment &&
        (t.status === "interrupted" || t.status === "failed") &&
        !t.items.some(
          (item) =>
            item.type === "agentMessage" &&
            item.text &&
            (item.id === fragment.id || item.text === fragment.text),
        )
      ) {
        result.push({
          key: t.id + ":partial:" + fragment.id,
          item: { type: "agentMessage", ...fragment },
          chat,
          partial: true,
        });
      }
      const notice = historyIssue(t);
      if (notice) result.push({ key: t.id + ":notice", notice });
    }
    return result;
  }, [turns, active, enhanced, partials, planKey, openPlanPreview]);
  useLayoutEffect(() => {
    const saved = reading.current;
    const el = scroll.current;
    if (!saved || !el || !turns) return;
    reading.current = undefined;
    // Older pages may no longer be loaded. Never restore into unrelated rows.
    if (saved.first !== turns[0]?.id) follow.current = true;
    el.scrollTop = follow.current ? el.scrollHeight : saved.top;
  }, [turns, scroll, reading, follow]);
  useLayoutEffect(() => {
    if (seek)
      scroll.current
        ?.querySelector(".short-history.located")
        ?.scrollIntoView({ block: "center" });
  }, [seek, scroll]);
  useLayoutEffect(() => {
    const target = anchor.current,
      el = scroll.current;
    if (!target || !el) return;
    const stop = () => {
      if (anchor.current === target) anchor.current = undefined;
      resize.disconnect();
      changes.disconnect();
      events.abort();
    };
    let alignedTop = el.scrollTop;
    const align = () => {
      if (anchor.current !== target || follow.current) return stop();
      const row = el.querySelector(
        '[data-row="' + CSS.escape(target.key) + '"]',
      );
      if (!row) return;
      const delta =
        (row.firstElementChild ?? row).getBoundingClientRect().top -
        el.getBoundingClientRect().top -
        target.offset;
      if (Math.abs(delta) > 0.75) el.scrollTop += delta;
      alignedTop = el.scrollTop;
    };
    const resize = new ResizeObserver(align);
    const changes = new MutationObserver(align);
    const events = new AbortController();
    for (const name of ["wheel", "touchstart", "pointerdown", "keydown"])
      window.addEventListener(name, stop, {
        signal: events.signal,
        capture: true,
      });
    // Focus, selection and programmatic navigation can scroll without a
    // wheel, pointer or key event. Don't restore an older anchor on the next
    // chart/Markdown mutation after the reader has moved on.
    if (enhanced)
      el.addEventListener(
        "scroll",
        () => {
          if (Math.abs(el.scrollTop - alignedTop) > 1) stop();
        },
        { signal: events.signal },
      );
    if (el.firstElementChild) resize.observe(el.firstElementChild);
    changes.observe(el, {
      childList: true,
      subtree: true,
      attributeFilter: ["style"],
    });
    align();
    return stop;
  }, [rows, anchor, scroll, follow, enhanced]);
  if (rows.length >= 80)
    return (
      <LongHistory
        {...{
          rows,
          scroll,
          follow,
          reading,
          snapshot,
          anchor,
          seek,
        }}
      />
    );
  return (
    <>
      {rows.map((row) => (
        <div
          key={row.key}
          data-row={row.key}
          className={
            row.key === seek?.key ? "short-history located" : "short-history"
          }
        >
          <RowContent row={row} />
        </div>
      ))}
    </>
  );
});
