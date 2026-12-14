import { memo, useLayoutEffect, useMemo, useRef, type RefObject } from "react";
import { useVirtualizer } from "@tanstack/react-virtual";
import { Item } from "./messages";

type Turn = {
  id: string;
  status: string;
  items: Array<{ id: string; type: string; summary?: string[] }>;
  error?: { message: string };
};
type Row = { key: string; item?: Turn["items"][number]; notice?: string };
type View = {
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
function LongHistory({ rows, scroll, follow }: { rows: Row[] } & View) {
  const list = useRef<HTMLDivElement>(null);
  const virtual = useVirtualizer({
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
  const total = virtual.getTotalSize();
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
  if (rows.length >= 80) return <LongHistory {...{ rows, scroll, follow }} />;
  return (
    <>
      {rows.map((row) => (
        <RowContent key={row.key} row={row} />
      ))}
    </>
  );
});
