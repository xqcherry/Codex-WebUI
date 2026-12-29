import { liveIssue } from "./execution";
import { useIssue } from "./issue-view";
import { AppError } from "./issue";
import { recoverRead } from "./recovery";
import { useEffect, type Dispatch, type SetStateAction } from "react";
import { post } from "./api";

type Runs = Record<string, any>;
type Change = { version: number; patch: any };

function apply(run: any, { version, patch }: Change) {
  if (version <= run.applied) return run;
  if (version !== run.applied + 1 || !patch)
    return { ...run, pending: {}, changes: undefined };
  const next = { ...run, applied: version };
  if (patch.item) {
    const index = run.items.findIndex((i: any) => i.id === patch.item.id);
    next.items = run.items.slice();
    if (index < 0) next.items.push(patch.item);
    else next.items[index] = patch.item;
  } else if ("delta" in patch) {
    next.items = run.items.map((item: any) => {
      if (item.id !== patch.itemId) return item;
      if (patch.k !== "summary")
        return { ...item, [patch.k]: (item[patch.k] ?? "") + patch.delta };
      if (item.type !== "reasoning" || patch.summaryIndex > item.summary.length)
        return item;
      const summary = item.summary.slice();
      summary[patch.summaryIndex] =
        (summary[patch.summaryIndex] ?? "") + patch.delta;
      return { ...item, summary };
    });
  } else Object.assign(next, patch);
  return next;
}

function change(run: any, update: Change) {
  if (!run.pending) return apply(run, update);
  // Unselected runs get a new baseline when opened, not a growing event log.
  if (!run.changes) return run;
  if (run.changes.length >= 4096)
    return { ...run, pending: {}, changes: undefined };
  return { ...run, changes: [...run.changes, update] };
}

export function updateRun(previous: any, message: any, sync = false) {
  const { patch, reloadItems, ...info } = message;
  const same = previous?.turnId === info.turnId ? previous : undefined;
  if (!sync && same && info.version < same.version) return same;
  info.issue = liveIssue(same?.issue, info.issue);
  if (info.items) return info;
  // A full sync may follow a missing frame or a new service generation.
  // Rebuild its content baseline instead of replaying stale patches.
  const old = sync ? undefined : same;
  const {
    items = [],
    plan,
    explanation,
    diff,
    applied = 0,
    pending,
    changes,
  } = old ?? {};
  const run = {
    ...info,
    items,
    plan,
    explanation,
    diff,
    applied,
    pending,
    changes,
  };
  if (patch || reloadItems)
    return change(run, { version: info.version, patch });
  if (!pending && info.version > applied) run.pending = {};
  return run;
}

export function updateDelta(run: any, p: any) {
  if (!run || run.turnId !== p.turnId) return run;
  const applied = run.applied ?? 0;
  return change(
    { ...run, applied, lastActivityAtMs: Date.now() },
    { version: p.version ?? applied + 1, patch: p },
  );
}

export function restore(run: any, version: number, content: any) {
  let next = {
    ...run,
    plan: undefined,
    diff: undefined,
    explanation: undefined,
    ...content,
    applied: version,
    pending: undefined,
    changes: undefined,
  };
  for (const update of run.changes) {
    next = apply(next, update);
    if (next.pending) break;
  }
  return next;
}

export function useRunContent(
  run: any,
  online: boolean,
  setRuns: Dispatch<SetStateAction<Runs>>,
) {
  const { threadId, turnId, pending } = run ?? {};
  const [issue, report, recovered] = useIssue(
    JSON.stringify([threadId, turnId]),
  );
  useEffect(() => {
    if (!pending || !online) return;
    const controller = new AbortController();
    const { signal } = controller;
    report();
    function update(fn: (current: any) => any) {
      setRuns((old) =>
        old[threadId]?.pending !== pending
          ? old
          : { ...old, [threadId]: fn(old[threadId]) },
      );
    }
    async function load() {
      update((current) => ({ ...current, changes: [] }));
      try {
        const decoder = new TextDecoder("utf-8", { fatal: true });
        let cursor,
          json = "",
          version;
        do {
          const page = await post(
            "run-items",
            { threadId, turnId, cursor },
            AbortSignal.any([signal, AbortSignal.timeout(30000)]),
          );
          if (signal.aborted) return;
          if (version !== undefined && version !== page.version)
            throw new AppError("runtime.snapshotExpired");
          version = page.version;
          cursor = page.next;
          json += decoder.decode(
            Uint8Array.from(atob(page.data), (c) => c.charCodeAt(0)),
            { stream: !!cursor },
          );
        } while (cursor);
        const content = JSON.parse(json);
        update((current) => restore(current, version, content));
      } catch (error) {
        if (signal.aborted || error instanceof AppError) throw error;
        throw new AppError("connection.invalidResponse", { cause: error });
      }
    }
    void recoverRead(load, signal, report).catch((error) => {
      if (!signal.aborted) report(error);
    });
    return () => {
      controller.abort();
      update((current) => ({ ...current, changes: undefined }));
    };
  }, [threadId, turnId, pending, online, setRuns, recovered, report]);
  return pending && online ? issue : undefined;
}
