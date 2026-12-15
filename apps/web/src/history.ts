import type { Turn } from "./timeline";

type Page = {
  thread: { id: string };
  turns: Turn[];
  nextCursor?: string | null;
  consumed?: string[];
  expanded?: boolean;
};

export function validate(page: Page, id: string) {
  const cursor = page?.nextCursor;
  const seen = new Set<string>();
  if (
    page?.thread?.id !== id ||
    !Array.isArray(page.turns) ||
    (cursor != null && (typeof cursor !== "string" || !cursor))
  )
    throw Error("历史分页或线程异常，请重新读取");
  for (const turn of page.turns) {
    if (
      !turn ||
      typeof turn.id !== "string" ||
      !turn.id ||
      seen.has(turn.id) ||
      !Array.isArray(turn.items)
    )
      throw Error("历史分页重复或格式异常，请重新读取");
    seen.add(turn.id);
  }
  return page;
}

// IDs are opaque. Only a contiguous suffix/prefix overlap establishes order.
function prefix(older: Turn[], newer: Turn[]) {
  const ids = new Set(newer.map((t) => t.id));
  const pivot = older.findIndex((t) => ids.has(t.id));
  if (pivot < 0) return older;
  if (older.slice(pivot).some((t, i) => t.id !== newer[i]?.id))
    throw Error("历史分页顺序异常，请重新读取");
  return older.slice(0, pivot);
}

export function prepend(current: Page, page: Page, cursor: string) {
  validate(page, current.thread.id);
  const consumed = [...(current.consumed ?? []), cursor];
  const add = prefix(page.turns, current.turns);
  if (page.nextCursor && (!add.length || consumed.includes(page.nextCursor)))
    throw Error("历史分页游标循环，请重新读取");
  return {
    ...current,
    expanded: true,
    consumed,
    nextCursor: page.nextCursor,
    turns: [...add, ...current.turns],
  };
}

export function refreshHistory(current: Page, page: Page) {
  if (!current.expanded || current.thread.id !== page.thread.id) return page;
  const keep = prefix(current.turns, page.turns);
  if (keep === current.turns) return page;
  return {
    ...page,
    expanded: true,
    consumed: current.consumed,
    nextCursor: current.nextCursor,
    turns: [...keep, ...page.turns],
  };
}
