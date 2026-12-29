import { mergeTurns, type Snapshot } from "./session.ts";

// Only native reads define pagination. A send acknowledgement can contain
// several recent turns from the BFF, but never advances the history cursor.
export function savedReceipt(
  current: Snapshot,
  response: Snapshot,
  key: string,
): Snapshot {
  return {
    ...current,
    busy: response.busy,
    canStop: response.canStop,
    turns: mergeTurns(
      current.turns,
      response.turns.filter((turn) => turn.key === key),
    ),
  };
}

export function savedHead(
  current: Snapshot,
  head: Snapshot,
  paged: boolean,
): Snapshot {
  if (!paged) return head;
  const first = head.turns[0]?.key;
  const boundary = current.turns.findIndex((turn) => turn.key === first);
  // A new, disjoint window needs a fresh cursor, not a gap in the middle.
  if (boundary < 0) return head;
  return {
    ...head,
    cursor: current.cursor,
    turns: mergeTurns(current.turns.slice(0, boundary), head.turns),
  };
}

export function prependPage(current: Snapshot, page: Snapshot): Snapshot {
  return {
    ...current,
    cursor: page.cursor,
    turns: mergeTurns(page.turns, current.turns),
  };
}
