import {
  createContext,
  useCallback,
  useContext,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type ReactNode,
} from "react";
import { httpStatus } from "../../../packages/protocol/src/issues.mts";
import { createIssue, normalizeIssue, type AppIssue } from "./issue";
import {
  IssueView,
  useIssue,
  useResource,
  type IssueValue,
} from "./issue-view";
import type { RecoveryObserver } from "./recovery";
import { useLocale } from "./i18n";

// Uncommitted values live only in the current unlocked workspace. Switching
// layers or closing a dialog does not silently discard or rebase a draft.
type Draft<D> = { version: string; value: D };
class Drafts {
  private records = new Map<string, Draft<unknown>>();
  private listeners = new Set<() => void>();
  subscribe = (event: () => void) => {
    this.listeners.add(event);
    return () => {
      this.listeners.delete(event);
    };
  };
  get<D>(key: string) {
    return this.records.get(key) as Draft<D> | undefined;
  }
  set<D>(key: string, next?: Draft<D>) {
    if (next) this.records.set(key, next);
    else this.records.delete(key);
    this.listeners.forEach((event) => event());
  }
}
const Context = createContext<Drafts | null>(null);
export function ConfigDrafts({ children }: { children: ReactNode }) {
  const [store] = useState(() => new Drafts());
  return <Context.Provider value={store}>{children}</Context.Provider>;
}

export function needsCheck(issue: AppIssue) {
  return (
    issue.recovery === "reconcile" ||
    (issue.recovery === "resolve" && httpStatus(issue.code) === 409)
  );
}

type Options<T> = {
  initial?: T;
  generation?: unknown;
  enabled?: boolean;
  invalidate?: () => void;
  pollMs?: number | ((data: T) => number | undefined);
};
type Review = {
  issue: IssueValue;
  checking: boolean;
  verified: boolean;
  conflict: boolean;
  blocked: boolean;
  rebase?: () => void;
  discard: () => void;
};

// A server rejection, a concurrent edit, and a lost write response are three
// different outcomes. Only the last two require another read. A readback may
// confirm a projected user value, never permission to repeat the mutation.
export function useSetting<T extends { version: string }, D>(
  key: string,
  read: (signal: AbortSignal, report: RecoveryObserver) => Promise<T>,
  options: Options<T> = {},
) {
  const [own] = useState(() => new Drafts());
  const store = useContext(Context) ?? own;
  const current = useCallback(() => store.get<D>(key), [store, key]);
  const record = useSyncExternalStore(store.subscribe, current);
  const [error, report, , owns] = useIssue(key);
  const [revision, bump] = useState(0);
  const [verification, mark] = useState<{
    key: string;
    state: "checking" | "verified" | "different";
  }>();
  const verificationForKey =
    verification?.key === key ? verification.state : undefined;
  const check = useRef<{
    key: string;
    draft?: Draft<D>;
    matches?: (value: T) => boolean;
  }>(undefined);
  const identity = useMemo(() => ({}), [revision, options.generation]);
  const resource = useResource<T>(
    key,
    async (signal, observe) => {
      const result = await read(signal, observe);
      signal.throwIfAborted();
      const pending = check.current;
      if (pending?.key === key) {
        check.current = undefined;
        if (pending.draft === current() && pending.matches?.(result)) {
          store.set(key);
          report();
          mark({ key, state: "verified" });
        } else {
          mark({ key, state: "different" });
        }
      }
      return result;
    },
    identity,
    { enabled: options.enabled, pollMs: options.pollMs },
  );
  const data = resource.data ?? options.initial;
  const checking = verificationForKey === "checking";
  const conflict =
    !!data &&
    !checking &&
    (verificationForKey === "different" ||
      (!!record && record.version !== data.version));
  function edit(value?: D) {
    if (value === undefined) store.set(key);
    else if (data)
      store.set(key, { version: record?.version ?? data.version, value });
    if (!conflict && !checking) {
      report();
      mark(undefined);
    }
  }
  function resolve(keep: boolean) {
    if (!data || resource.pending || resource.issue) return;
    options.invalidate?.();
    if (keep && record)
      store.set(key, { version: data.version, value: record.value });
    else store.set(key);
    report();
    mark(undefined);
  }
  const refresh = useCallback(() => {
    options.invalidate?.();
    bump((n) => n + 1);
  }, [options.invalidate]);
  function saved(value?: T) {
    const latest = current();
    if (latest === record) store.set(key);
    else if (value && latest && record && latest.version === record.version)
      // The user kept editing while our own write was in flight. Carry
      // forward only that draft, not one rebased against an external edit.
      store.set(key, { ...latest, version: value.version });
    // The completed write still belongs to the original draft store, not
    // to a verification the user may since have started on a different key.
    if (!owns()) {
      options.invalidate?.();
      return;
    }
    check.current = undefined;
    mark(undefined);
    report();
    if (value) resource.replace(value);
    else refresh();
  }
  function failed(error: unknown, matches?: (actual: T) => boolean) {
    const issue = normalizeIssue(error);
    if (!issue || !owns()) return;
    report(issue);
    if (!needsCheck(issue)) return;
    check.current = {
      key,
      draft: record,
      matches: issue.recovery === "reconcile" ? matches : undefined,
    };
    mark({ key, state: "checking" });
    refresh();
  }
  const review: Review = {
    issue:
      resource.issue ??
      (checking ? undefined : error) ??
      (conflict ? createIssue("config.changed") : undefined),
    checking: checking && !resource.issue,
    verified: verificationForKey === "verified",
    conflict: conflict && !resource.issue && !resource.pending,
    blocked:
      options.enabled === false ||
      checking ||
      conflict ||
      !!resource.issue ||
      resource.pending,
    discard: () => resolve(false),
    rebase: record ? () => resolve(true) : undefined,
  };
  return {
    data,
    draft: record?.value,
    edit,
    report,
    saved,
    failed,
    refresh,
    review,
  };
}

export function ConfigReview({
  state,
  children,
}: {
  state: Review;
  children?: ReactNode;
}) {
  const { t } = useLocale();
  return (
    <>
      <IssueView issue={state.issue} />
      {state.checking && <small role="status">{t("正在核对当前设置…")}</small>}
      {state.verified && (
        <small role="status">{t("当前值与编辑一致，未重复写入")}</small>
      )}
      {state.conflict && (
        <section className="config-review" aria-label={t("核对配置变化")}>
          {children}
          {state.rebase && (
            <button onClick={state.rebase} type="button">
              {t("保留草稿并使用最新基线")}
            </button>
          )}
          <button onClick={state.discard} type="button">
            {state.rebase ? t("放弃草稿并采用当前值") : t("已核对当前值")}
          </button>
        </section>
      )}
    </>
  );
}
