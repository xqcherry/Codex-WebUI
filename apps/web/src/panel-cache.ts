import { createContext, useContext, useEffect, useState } from "react";
import { post } from "./api";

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
};

export class PanelCache {
  private entries = new Map<string, Entry>();
  private warming = false;
  invalidate(...paths: Path[]) {
    for (const key of this.entries.keys())
      if (paths.some((path) => key.startsWith(path + ":")))
        this.entries.delete(key);
  }
  resource<T>(path: Path, body: unknown, revision = 0) {
    const key = path + ":" + JSON.stringify(body);
    const entries = this.entries;
    const current = () => entries.get(key);
    const fresh = () => {
      const e = current();
      return e?.revision === revision && e.until > Date.now();
    };
    const read = (): Promise<T> => {
      const prev = current();
      if (fresh()) return Promise.resolve(prev!.data as T);
      if (prev?.revision === revision && prev.pending)
        return prev.pending as Promise<T>;
      const entry: Entry = { data: prev?.data, until: 0, revision };
      entries.set(key, entry);
      entry.pending = post(path, body)
        .then((data) => {
          entry.data = data;
          entry.until = Date.now() + seconds[path] * 1000;
          return data;
        })
        .finally(() => {
          entry.pending = undefined;
          if (entries.size > 32)
            for (const [k, v] of entries)
              if (!v.pending && k !== key) {
                entries.delete(k);
                break;
              }
        });
      return entry.pending as Promise<T>;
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
