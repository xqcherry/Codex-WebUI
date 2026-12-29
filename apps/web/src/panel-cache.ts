import type { RecoveryObserver } from "./recovery";
import type { AppIssue } from "./issue";
import { createContext, useContext, useEffect, useState } from "react";
import { post } from "./api.ts";

const seconds = {
  "permission-profiles": 30,
  "agent-tasks": 5,
  automations: 15,
  presets: 30,
  defaults: 30,
  worktrees: 10,
};
type Path = keyof typeof seconds;
type Entry = {
  data?: unknown;
  until: number;
  revision: number;
  pending?: Promise<unknown>;
  controller?: AbortController;
  subscribers?: Set<RecoveryObserver>;
  issue?: AppIssue;
};

export class PanelCache {
  private entries = new Map<string, Entry>();
  private warming = false;
  dispose() {
    for (const entry of this.entries.values()) entry.controller?.abort();
    this.entries.clear();
  }
  invalidate(...paths: Path[]) {
    for (const key of this.entries.keys())
      if (paths.some((path) => key.startsWith(path + ":"))) this.drop(key);
  }
  private drop(key: string) {
    const old = this.entries.get(key);
    this.entries.delete(key);
    old?.controller?.abort();
  }
  resource<T>(path: Path, body: unknown, revision = 0) {
    const key = path + ":" + JSON.stringify(body);
    const entries = this.entries;
    const current = () => entries.get(key);
    const fresh = () => {
      const e = current();
      return e?.revision === revision && e.until > Date.now();
    };
    // Share transport, not ownership: leaving one panel must not cancel
    // another reader. Hover prefetch yields to a real subscriber.
    const read = async (
      signal?: AbortSignal,
      report?: RecoveryObserver,
    ): Promise<T> => {
      signal?.throwIfAborted();
      const prev = current();
      if (fresh()) return prev!.data as T;
      let entry: Entry;
      if (
        prev?.revision === revision &&
        prev.pending &&
        !prev.controller?.signal.aborted
      ) {
        entry = prev;
      } else {
        this.drop(key);
        const controller = new AbortController();
        entry = {
          data: prev?.data,
          until: 0,
          revision,
          controller,
          subscribers: new Set(),
        };
        entries.set(key, entry);
        // Offline reads can notify synchronously. Attach the first owner
        // below before deciding that an observer-less read is a prefetch.
        entry.pending = Promise.resolve()
          .then(() =>
            post(path, body, controller.signal, (issue) => {
              entry.issue = issue;
              // A healthy in-flight cache refresh may populate the next open.
              // Once abandoned it may not spend any retry budget.
              if (issue && !entry.subscribers?.size) controller.abort();
              entry.subscribers?.forEach((observer) => observer(issue));
            }),
          )
          .then((data) => {
            controller.signal.throwIfAborted();
            entry.data = data;
            entry.until = Date.now() + seconds[path] * 1000;
            return data;
          })
          .finally(() => {
            entry.pending = undefined;
            entry.controller = undefined;
            if (entries.size > 32)
              for (const [k, v] of entries)
                if (!v.pending && k !== key) {
                  entries.delete(k);
                  break;
                }
          });
      }
      const subscriber = (issue?: AppIssue) => report?.(issue);
      const release = () => {
        entry.subscribers?.delete(subscriber);
        if (!entry.subscribers?.size && signal?.aborted && entry.issue)
          entry.controller?.abort();
      };
      if (signal) {
        entry.subscribers!.add(subscriber);
        if (entry.issue) subscriber(entry.issue);
        signal.addEventListener("abort", release, { once: true });
      }
      try {
        const result = (await entry.pending) as T;
        signal?.throwIfAborted();
        return result;
      } finally {
        signal?.removeEventListener("abort", release);
        release();
      }
    };
    const warm = () => {
      if (this.warming || fresh()) return;
      this.warming = true;
      void read()
        .catch(() => {})
        .finally(() => {
          this.warming = false;
        });
    };
    return {
      key,
      remaining: () => Math.max(0, (current()?.until ?? 0) - Date.now()),
      replace: (data: T) => {
        this.drop(key);
        entries.set(key, {
          data,
          revision,
          until: Date.now() + seconds[path] * 1000,
        });
      },
      peek: () => current()?.data as T | undefined,
      fresh,
      read,
      warm,
      intent: { onMouseEnter: warm, onFocus: warm, onTouchStart: warm },
    };
  }
}
export const Panels = createContext<PanelCache | null>(null);
export function usePanels() {
  const cache = useContext(Panels);
  if (!cache) throw Error("Missing panel cache provider");
  return cache;
}
export function useSlow(pending: boolean) {
  const [slow, set] = useState(false);
  useEffect(() => {
    if (!pending) {
      set(false);
      return;
    }
    const id = setTimeout(() => set(true), 120);
    return () => clearTimeout(id);
  }, [pending]);
  return pending && slow;
}

// Reset displayed server data on identity changes without remounting draft controls.
export function usePanelData<T>(initial: () => T | undefined) {
  const cache = usePanels();
  const [snapshot, set] = useState(() => ({ cache, data: initial() }));
  if (snapshot.cache !== cache) set({ cache, data: initial() });
  return [
    snapshot.cache === cache ? snapshot.data : undefined,
    (data: T | undefined) => set({ cache, data }),
  ] as const;
}
