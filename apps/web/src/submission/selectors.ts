import type { Submission } from "./types.ts";

export function matching<T>(
  rows: readonly Submission<T>[],
  ids: ReadonlySet<string>,
) {
  return rows.filter((row) => ids.has(row.clientId));
}
