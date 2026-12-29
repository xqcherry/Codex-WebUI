import { terminal, transition } from "./reducer.ts";
import { matching } from "./selectors.ts";
import type { Submission, SubmissionKind, Transition } from "./types.ts";

type Listener = () => void;
const empty: readonly never[] = [];
export class SubmissionStore<T extends object> {
  private rows = new Map<string, Submission<T>>();
  private snapshots = new Map<string, readonly Submission<T>[]>();
  private listeners = new Map<string, Set<Listener>>();

  get(clientId: string) {
    return this.rows.get(clientId);
  }
  list(owner: string) {
    return this.snapshots.get(owner) ?? empty;
  }
  subscribe(owner: string, listener: Listener) {
    const set = this.listeners.get(owner) ?? new Set<Listener>();
    set.add(listener);
    this.listeners.set(owner, set);
    return () => {
      set.delete(listener);
      if (!set.size && this.listeners.get(owner) === set)
        this.listeners.delete(owner);
    };
  }

  private publish(...owners: string[]) {
    const changed = new Set(owners);
    for (const owner of changed) {
      const rows = [...this.rows.values()].filter((row) => row.owner === owner);
      if (rows.length) this.snapshots.set(owner, rows);
      else this.snapshots.delete(owner);
    }
    for (const owner of changed)
      this.listeners.get(owner)?.forEach((fn) => fn());
  }

  // Controllers snapshot nested settings and attachment lists before creation.
  create(owner: string, kind: SubmissionKind, payload: T) {
    const row: Submission<T> = {
      clientId: crypto.randomUUID(),
      owner,
      kind,
      payload: Object.freeze({ ...payload }),
      createdAt: Date.now(),
      phase: "created",
    };
    this.rows.set(row.clientId, row);
    this.publish(owner);
    return row;
  }

  // Use the captured revision, not just the ID: an older attempt may finish
  // while the same submission is already being retried after a busy response.
  advance(expected: Submission<T>, event: Transition) {
    if (this.get(expected.clientId) !== expected) return;
    const next = transition(expected, event);
    if (next === expected) return;
    this.rows.set(next.clientId, next);
    this.publish(expected.owner, next.owner);
    return next;
  }

  reconcile(owner: string, ids: ReadonlySet<string>) {
    for (const row of matching(this.list(owner), ids)) {
      // Unknown writes also need editor recovery; the owner acknowledges
      // those explicitly. A POST still in flight consumes its own proof.
      if (row.phase !== "submitting" && row.phase !== "accepted") continue;
      const done = this.advance(row, { phase: "reconciled" });
      if (done && row.phase === "accepted") this.remove(done);
    }
  }

  // Authentication scope ended. Late completions still carry the old
  // revision and cannot repopulate an emptied store.
  clear() {
    const owners = [...this.snapshots.keys()];
    this.rows.clear();
    this.publish(...owners);
  }

  remove(row: Submission<T>) {
    if (!terminal(row.phase) || this.get(row.clientId) !== row) return;
    this.rows.delete(row.clientId);
    this.publish(row.owner);
  }
}
