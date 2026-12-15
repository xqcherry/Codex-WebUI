import { memo, useLayoutEffect, useMemo, useRef, type RefObject } from "react";
import { useVirtualizer, type VirtualItem } from "@tanstack/react-virtual";
import { Item } from "./messages";

export type Turn = {
  id: string;
  status: string;
  items: Array<{
    id: string;
    type: string;
    summary?: string[];
    text?: string;
    content?: Array<{ type?: string; text?: string }>;
  }>;
  error?: { message: string };
};
type Row = { key: string; item?: Turn["items"][number]; notice?: string };
export type Reading = { top: number; first?: string; sizes?: VirtualItem[] };
type View = {
  seek?: { key: string };
  reading: RefObject<Reading | undefined>;
  snapshot: RefObject<(() => VirtualItem[]) | undefined>;
  scroll: RefObject<HTMLDivElement | null>;
  follow: RefObject<boolean>;
};
const RowContent = memo(function RowContent({ row }: { row: Row }) {
  return row.notice ? (
    <small role="status">{row.notice}</small>
  ) : (
    <Item item={row.item} />
  );
});
function LongHistory({
  rows,
  scroll,
  follow,
  reading,
  snapshot,
  seek,
}: { rows: Row[] } & View) {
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
      aria-label="对话历史"
      style={{ height: total, position: "relative" }}
    >
      {virtual.getVirtualItems().map((row) => (
        <div
          key={row.key}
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
  active,
  scroll,
  follow,
  reading,
  snapshot,
  seek,
}: { turns?: Turn[]; active?: string } & View) {
  const rows = useMemo(() => {
    const result: Row[] = [];
    for (const t of turns ?? []) {
      if (t.id === active) continue;
      for (const item of t.items) {
        if (item.type === "reasoning" && !item.summary?.length) continue;
        result.push({ key: t.id + ":" + item.id, item });
      }
      const notice =
        t.error?.message ||
        (t.status === "interrupted"
          ? "已中断"
          : t.status === "failed"
            ? "执行失败"
            : "");
      if (notice) result.push({ key: t.id + ":notice", notice });
    }
    return result;
  }, [turns, active]);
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
  if (rows.length >= 80)
    return (
      <LongHistory {...{ rows, scroll, follow, reading, snapshot, seek }} />
    );
  return (
    <>
      {rows.map((row) => (
        <div
          key={row.key}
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
