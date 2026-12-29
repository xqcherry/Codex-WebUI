import {
  createIssue,
  settledIssue,
} from "../../packages/protocol/src/issues.mts";
import {
  networkIssue,
  publicTurnError,
  turnIssue,
  type NetworkIssue,
} from "./network-error.mts";
import { diagnosticIssue } from "./problem.mts";

export type Completion = {
  status: "completed" | "failed" | "interrupted";
  issue?: NetworkIssue;
};
type Progress = { issue?: NetworkIssue; completion?: Completion };

export function completeTurn(
  status: unknown,
  error: unknown,
  current?: NetworkIssue,
  phase: "turn" | "history" = "turn",
): Completion {
  // A generic trailing completion (or buffered output) is not evidence that
  // a non-retryable error recovered. A user interrupt does end a retry.
  const fatal = current && !current.retry;
  if (!fatal && !error && status === "completed") return { status };
  if (!fatal && status === "interrupted") return { status };
  const final = networkIssue(error);
  const issue =
    fatal && current.code !== "turn.failed"
      ? current
      : final && final.code !== "turn.failed"
        ? turnIssue(final)
        : current
          ? turnIssue(settledIssue(current)!)
          : turnIssue(diagnosticIssue(createIssue("turn.failed"), phase));
  return { status: "failed", issue };
}

// Each native start has its own tracker, including queue entries, side turns
// and subagents. Keep only sanitized notices racing the RPC receipt; never
// use an unconfirmed turn id to steer, interrupt or approve a request.
export class TurnTracker {
  private early = new Map<string, Progress>();
  private bound?: string;
  private state: Progress = {};

  get issue() {
    return this.state.issue;
  }
  get completion() {
    return this.state.completion;
  }

  bind(id: unknown) {
    if (typeof id !== "string" || !id || id.length > 256) return false;
    if (this.bound) return this.bound === id;
    this.bound = id;
    this.state = this.early.get(id) ?? {};
    this.early.clear();
    return true;
  }

  notice(method: "error" | "turn/completed", params: any) {
    const id = params.turnId ?? params.turn?.id;
    if (
      typeof id !== "string" ||
      !id ||
      id.length > 256 ||
      (this.bound && this.bound !== id)
    )
      return false;
    const state = this.bound ? this.state : (this.early.get(id) ?? {});
    if (state.completion) return false;
    if (method === "error") {
      if (
        typeof params.willRetry !== "boolean" ||
        !params.error ||
        (state.issue && !state.issue.retry)
      )
        return false;
      state.issue = publicTurnError(params.error, "turn", params.willRetry);
    } else {
      state.completion = completeTurn(
        params.turn?.status,
        params.turn?.error,
        state.issue,
      );
      state.issue = state.completion.issue;
    }
    if (this.bound) return true;
    if (this.early.size >= 8 && !this.early.has(id))
      this.early.delete(this.early.keys().next().value!);
    this.early.set(id, state);
    return false;
  }

  output(id: string, text: unknown, previous?: string) {
    if (
      this.bound !== id ||
      !this.state.issue?.retry ||
      typeof text !== "string" ||
      !text ||
      text === previous
    )
      return false;
    delete this.state.issue;
    return true;
  }
}

// Stored outside the serializable run; owners disappear on completion,
// generation changes and panel disposal.
const trackers = new WeakMap<object, TurnTracker>();
export function trackTurn(owner: object) {
  let tracker = trackers.get(owner);
  if (!tracker) trackers.set(owner, (tracker = new TurnTracker()));
  return tracker;
}
