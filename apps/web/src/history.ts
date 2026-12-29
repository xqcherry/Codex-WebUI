import { AppError } from "./issue.ts";
import type { Turn } from "./timeline";

type Page = {
  expressionMode?: "chat" | "work";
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
    throw new AppError("thread.history");
  for (const turn of page.turns) {
    if (
      !turn ||
      typeof turn.id !== "string" ||
      !turn.id ||
      seen.has(turn.id) ||
      !Array.isArray(turn.items)
    )
      throw new AppError("thread.history");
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
    throw new AppError("thread.history");
  return older.slice(0, pivot);
}

export function prepend(current: Page, page: Page, cursor: string) {
  validate(page, current.thread.id);
  const consumed = [...(current.consumed ?? []), cursor];
  const add = prefix(page.turns, current.turns);
  if (page.nextCursor && (!add.length || consumed.includes(page.nextCursor)))
    throw new AppError("thread.history");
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

// Only for painting while /history revalidates. Never use a preview for
// commands, pagination, occupancy, or determining whether a turn is active.
type Version = {
  id: string;
  cwd: string;
  updatedAt: string;
  archived: boolean;
};
export class RecentHistory {
  entries = new Map<
    string,
    { version: Version; turns: Turn[]; earlier: boolean; until: number }
  >();
  remember(version: Version, turns: Turn[], earlier: boolean) {
    this.entries.delete(version.id);
    if (
      !version.updatedAt ||
      version.archived ||
      !turns.length ||
      turns.some((t) => t.status === "inProgress") ||
      JSON.stringify(turns).length > 1_500_000
    )
      return;
    this.entries.set(version.id, {
      version,
      earlier,
      turns,
      until: performance.now() + 30_000,
    });
    if (this.entries.size > 4)
      this.entries.delete(this.entries.keys().next().value!);
  }
  read(thread?: Version) {
    if (!thread || thread.archived) return;
    const row = this.entries.get(thread.id);
    if (
      row &&
      row.until > performance.now() &&
      row.version.cwd === thread.cwd &&
      row.version.updatedAt === thread.updatedAt
    )
      return row;
  }
}
