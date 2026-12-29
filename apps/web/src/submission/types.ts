export type SubmissionKind =
  "send" | "steer" | "enqueue" | "side" | "implementPlan";
export type SubmissionPhase =
  | "created"
  | "queued"
  | "preparing"
  | "submitting"
  | "accepted"
  | "reconciled"
  | "rejected"
  | "failed"
  | "uncertain"
  | "cancelled";

export type Submission<T> = Readonly<{
  clientId: string;
  owner: string;
  kind: SubmissionKind;
  phase: SubmissionPhase;
  payload: Readonly<T>;
  createdAt: number;
  targetId?: string;
  error?: string;
}>;

export type Transition =
  | { phase: "accepted" | "reconciled"; targetId?: string }
  | { phase: "failed" | "rejected"; error: string }
  | { phase: "uncertain"; targetId?: string; error: string }
  | { phase: "queued" | "preparing" | "submitting" | "cancelled" };
