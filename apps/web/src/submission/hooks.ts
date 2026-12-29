import { useCallback, useSyncExternalStore } from "react";
import type { SubmissionStore } from "./store.ts";

export function useSubmissions<T extends object>(
  store: SubmissionStore<T>,
  owner: string,
) {
  const subscribe = useCallback(
    (listener: () => void) => store.subscribe(owner, listener),
    [store, owner],
  );
  return useSyncExternalStore(subscribe, () => store.list(owner));
}
