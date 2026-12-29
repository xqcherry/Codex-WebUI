import type { Submission, SubmissionPhase, Transition } from "./types.ts";

const edges: Record<SubmissionPhase, readonly SubmissionPhase[]> = {
  created: ["queued", "preparing", "cancelled"],
  queued: ["preparing", "cancelled"],
  preparing: ["submitting", "failed", "cancelled"],
  // A busy response guarantees that the server did not start this operation.
  submitting: [
    "queued",
    "accepted",
    "reconciled",
    "uncertain",
    "failed",
    "rejected",
  ],
  uncertain: ["accepted", "reconciled", "failed", "rejected"],
  accepted: ["reconciled"],
  cancelled: [],
  failed: [],
  rejected: [],
  reconciled: [],
};
export function terminal(phase: SubmissionPhase) {
  return edges[phase].length === 0;
}
export function transition<T>(
  row: Submission<T>,
  event: Transition,
): Submission<T> {
  if (!edges[row.phase].includes(event.phase)) return row;
  const targetId = ("targetId" in event && event.targetId) || row.targetId;
  if (row.targetId && targetId !== row.targetId) return row;
  return {
    ...row,
    phase: event.phase,
    owner: event.phase === "uncertain" ? row.owner : (targetId ?? row.owner),
    targetId,
    error: "error" in event ? event.error : undefined,
  };
}
