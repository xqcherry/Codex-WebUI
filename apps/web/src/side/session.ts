export type SideDraft = { text: string; files?: File[] };
export type Options = { model?: string; effort?: string };
export type Source = { parentId: string; cwd: string; savedId?: string };
export type SideTurn = {
  issue?: import("../issue").AppIssue;
  key: string;
  text: string;
  attachments: string[];
  answer: string;
  status: "starting" | "running" | "completed" | "interrupted" | "failed";
};
export type Snapshot = {
  turns: SideTurn[];
  busy: boolean;
  canStop: boolean;
  cursor?: string | null;
};
export const empty: Snapshot = { turns: [], busy: false, canStop: false };
export const blank: SideDraft = { text: "" };
export function hasContent(draft: SideDraft) {
  return !!(draft.text || draft.files?.length);
}
export function mergeTurns(older: SideTurn[], newer: SideTurn[]) {
  const byKey = new Map(older.map((t) => [t.key, t]));
  for (const turn of newer) byKey.set(turn.key, turn);
  return [...byKey.values()];
}
