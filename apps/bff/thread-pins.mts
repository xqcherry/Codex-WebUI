import { z } from "zod";
import type { Summary } from "../../packages/protocol/src/local-threads.mts";
import { Problem } from "./native.mts";
import { presentThread } from "./plan-links.mts";
import { store } from "./settings.mts";

const limit = 200;
const pins = await store(
  "thread-pins",
  z.strictObject({
    threadIds: z
      .array(z.string().uuid())
      .max(limit)
      .refine((ids) => new Set(ids).size === ids.length),
  }),
  { threadIds: [] },
);

export const isPinned = (id: string) => pins.get().threadIds.includes(id);

// Serialize validation with deletion, not just the final file replacement.
let queue = Promise.resolve();
function mutate(operation: () => Promise<boolean>) {
  const pending = queue.then(operation);
  queue = pending.then(
    () => {},
    () => {},
  );
  return pending;
}

export function forgetPins(ids: string[]) {
  return mutate(async () => {
    if (!ids.some(isPinned)) return false;
    const removed = new Set(ids);
    await pins.update(({ threadIds }) => ({
      threadIds: threadIds.filter((id) => !removed.has(id)),
    }));
    return true;
  });
}

type Lookup = (id: string) => Promise<Summary>;

export function setPin(id: string, pinned: boolean, visible: Lookup) {
  if (!pinned) return forgetPins([id]);
  return mutate(async () => {
    const thread = await visible(id);
    if (thread.archived) throw new Problem("thread.pinArchived");
    if (isPinned(id)) return false;
    if (pins.get().threadIds.length >= limit)
      throw new Problem("thread.pinLimit");
    await pins.update(({ threadIds }) => ({ threadIds: [id, ...threadIds] }));
    return true;
  });
}

export async function pinnedThreads(
  visible: Lookup,
  favorites: ReadonlySet<string> = new Set(),
) {
  if (pins.locked) throw new Problem("thread.pinSettings");
  // Unpinning an off-page favorite must not make it disappear. Resolve
  // both sections with a single bounded pool; only pin IDs live on disk.
  const pinned = pins.get().threadIds;
  const ids = [...new Set([...pinned, ...favorites])];
  const rows: (Summary | undefined)[] = new Array(ids.length);
  let next = 0;
  async function worker() {
    while (next < ids.length) {
      const i = next++;
      const row = await visible(ids[i]).catch(() => null);
      if (row && !row.archived) rows[i] = row;
    }
  }
  await Promise.all(Array.from({ length: Math.min(4, ids.length) }, worker));
  const present = (row: Summary | undefined) =>
    row ? [presentThread(row)] : [];
  return {
    items: rows.slice(0, pinned.length).flatMap(present),
    favorites: rows.slice(pinned.length).flatMap(present),
  };
}
