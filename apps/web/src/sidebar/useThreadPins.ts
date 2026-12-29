import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { post } from "../api";
import { mergePinned } from "./model/navigation";
import type { Thread } from "./model/types";

const empty: Thread[] = [];

export function useThreadPins(
  loaded: Thread[],
  stars: string[],
  archive: boolean,
  connected: boolean,
  report: (message: string) => void,
) {
  const [summaries, setSummaries] = useState({
    items: empty,
    favorites: empty,
  });
  const [revision, revise] = useState(0);
  const [failed, setFailed] = useState(false);
  const [saving, setSaving] = useState(false);
  const writing = useRef(false);
  const refresh = useCallback(() => revise((n) => n + 1), []);
  useEffect(() => {
    if (!connected) return;
    const controller = new AbortController();
    const { signal } = controller;
    const timer = setTimeout(() => {
      post("thread-pins", {}, signal)
        .then(({ items, favorites = [] }) => {
          if (signal.aborted) return;
          if (!Array.isArray(items)) throw Error();
          setSummaries({ items, favorites });
          setFailed(false);
        })
        .catch(() => {
          if (!signal.aborted) setFailed(true);
        });
    }, 50);
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [connected, revision]);
  const active = archive ? empty : summaries.items;
  const ids = useMemo(() => new Set(active.map((t) => t.id)), [active]);
  const list = useMemo(() => {
    if (archive) return loaded;
    const fallback = summaries.favorites.filter((t) => stars.includes(t.id));
    return mergePinned(loaded, active, fallback);
  }, [loaded, active, archive, summaries.favorites, stars]);
  async function set(threadId: string, pinned: boolean) {
    if (writing.current) return;
    writing.current = true;
    setSaving(true);
    try {
      await post("thread-pin", { threadId, pinned });
      refresh();
    } catch (e) {
      report((e as Error).message);
    } finally {
      writing.current = false;
      setSaving(false);
    }
  }
  return { list, ids, refresh, set, saving, failed };
}
