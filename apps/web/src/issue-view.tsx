import {
  Component,
  createContext,
  useCallback,
  useContext,
  useEffect,
  useEffectEvent,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { CircleAlert, Info, LoaderCircle, WifiOff } from "lucide-react";
import { useLocale } from "./i18n";
import {
  createIssue,
  describeIssue,
  diagnose,
  diagnosticText,
  isCancelled,
  normalizeIssue,
  type AppIssue,
} from "./issue";
import type { RecoveryObserver } from "./recovery";
import { recovering } from "../../../packages/protocol/src/issues.mts";

// The provider owns only connectivity. A failed write or read stays with its
// editor, resource or turn, including while another dialog is displayed.
const Service = createContext<{
  issue?: AppIssue;
  report: (issue?: AppIssue) => void;
  epoch: number;
}>({ report: () => {}, epoch: 0 });

export function IssueProvider({ children }: { children: ReactNode }) {
  const [issue, set] = useState<AppIssue>();
  const [epoch, bump] = useState(0);
  const down = useRef(false);
  const interruption = useRef<AppIssue>(undefined);
  const offline = useRef(navigator.onLine === false);
  const reconcile = useCallback(() => {
    // Browser connectivity and the event stream recover independently.
    // A browser 'online' event is not an authenticated SSE handshake.
    const next = offline.current
      ? recovering(createIssue("connection.offline"), "reconnect")
      : interruption.current;
    if (down.current && !next) bump((n) => n + 1);
    down.current = !!next;
    set(next);
  }, []);
  const report = useCallback(
    (next?: AppIssue) => {
      interruption.current = next;
      reconcile();
    },
    [reconcile],
  );
  useEffect(() => {
    const lost = () => {
      offline.current = true;
      reconcile();
    };
    const restored = () => {
      offline.current = false;
      reconcile();
    };
    if (offline.current) lost();
    window.addEventListener("offline", lost);
    window.addEventListener("online", restored);
    return () => {
      window.removeEventListener("offline", lost);
      window.removeEventListener("online", restored);
    };
  }, [reconcile]);
  const state = useMemo(
    () => ({ issue, report, epoch }),
    [issue, report, epoch],
  );
  return <Service.Provider value={state}>{children}</Service.Provider>;
}

export const useServiceIssues = () => useContext(Service);

// Confirmations share placement and dismissal with their preceding problem,
// but are local UI state: never an error, spinner or server-supplied message.
export class Confirmation {
  readonly label: string;
  constructor(label: string) {
    this.label = label;
  }
}

// Strings are local validation text, not a recovery policy. The third return
// value invalidates exhausted reads only on an actual recovery event.
export type IssueValue = AppIssue | Confirmation | string | undefined;
export function issueOf(value: IssueValue) {
  return typeof value === "string" || value instanceof Confirmation
    ? undefined
    : value;
}

export function useIssue(scope?: string) {
  const { epoch } = useServiceIssues();
  const [{ seen, revision }, refresh] = useState({ seen: epoch, revision: 0 });
  const [value, set] = useState<IssueValue>();
  const identity = useMemo(() => ({}), [scope]);
  const current = useRef<object | null>(identity);
  useLayoutEffect(() => {
    current.current = identity;
    set(undefined);
    return () => {
      current.current = null;
    };
  }, [identity]);
  const owns = useCallback(() => current.current === identity, [identity]);
  const report = useCallback(
    (error?: unknown) => {
      if (!owns() || isCancelled(error)) return;
      set(
        !error
          ? undefined
          : typeof error === "string" || error instanceof Confirmation
            ? error
            : normalizeIssue(error),
      );
    },
    [owns],
  );
  // Derive the revision *before* any effects start. A connection change
  // and an exhausted read often become eligible in the same render; a
  // separate passive effect here would start and then abort a second read.
  if (seen !== epoch) {
    const issue = issueOf(value);
    const exhausted =
      issue?.recovery === "retryRead" && issue.severity !== "info";
    refresh({ seen: epoch, revision: exhausted ? revision + 1 : revision });
  }
  return [value, report, revision, owns] as const;
}

// Resource identity and revalidation are separate: same-key failures keep the
// last good value. A different key must never paint or submit the old value.
export function useResource<T>(
  key: string | undefined,
  read: (signal: AbortSignal, observe: RecoveryObserver) => Promise<T>,
  revision: unknown = 0,
  {
    enabled = true,
    pollMs,
    debounceMs,
  }: {
    enabled?: boolean;
    debounceMs?: number;
    pollMs?: number | ((data: T) => number | undefined);
  } = {},
) {
  const [issue, report, recovered, owns] = useIssue(key);
  const [snapshot, set] = useState<{ key: string; data: T }>();
  const [pending, wait] = useState(!!key);
  const load = useEffectEvent(read);
  const interval = useEffectEvent((data: T) =>
    typeof pollMs === "function" ? pollMs(data) : pollMs,
  );
  // A save for a previous file, project or configuration layer may finish
  // after the next one has loaded. Never displace the active snapshot.
  const replace = useCallback(
    (data: T) => {
      if (key && owns()) set({ key, data });
    },
    [key, owns],
  );
  useEffect(() => {
    if (!key) {
      set(undefined);
      wait(false);
      return;
    }
    if (!enabled) {
      wait(false);
      return;
    }
    const controller = new AbortController();
    const { signal } = controller;
    let timer: ReturnType<typeof setTimeout>;
    let delay: number | undefined;
    function schedule() {
      if (!signal.aborted && delay) timer = setTimeout(readNext, delay);
    }
    async function readNext(background = true) {
      if (background && document.hidden) return schedule();
      if (!background) {
        wait(true);
        report();
      }
      try {
        const data = await load(signal, (problem) => {
          if (!signal.aborted) report(problem);
        });
        if (signal.aborted) return;
        replace(data);
        report();
        delay = interval(data);
        // Only success schedules the next poll. A failed read has already
        // spent its retry budget and waits for re-entry or invalidation.
        schedule();
      } catch (error) {
        if (!signal.aborted) report(error);
      } finally {
        if (!signal.aborted) wait(false);
      }
    }
    if (debounceMs) timer = setTimeout(() => readNext(false), debounceMs);
    else void readNext(false);
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [key, revision, recovered, report, replace, enabled, debounceMs]);
  return {
    data: snapshot?.key === key ? snapshot?.data : undefined,
    issue,
    pending,
    replace,
  };
}

function Diagnostic({
  issue,
  description,
}: {
  issue: AppIssue;
  description: string;
}) {
  const { t: tr } = useLocale();
  const [open, expand] = useState(false);
  const [copied, mark] = useState<boolean>();
  const text = diagnosticText(issue);
  return (
    <span className="issue-diagnostic" data-expanded={open}>
      <button
        type="button"
        aria-describedby={description}
        aria-expanded={open}
        onClick={() => expand(!open)}
      >
        {tr("诊断详情")}
      </button>
      {open && (
        <>
          <code dir="ltr">{text}</code>
          <button
            type="button"
            onClick={async () => {
              try {
                await navigator.clipboard.writeText(text);
                mark(true);
              } catch {
                mark(false);
              }
            }}
          >
            {copied ? tr("已复制") : tr("复制诊断信息")}
          </button>
          {copied === false && (
            <span role="status">{tr("请手动复制诊断信息")}</span>
          )}
        </>
      )}
    </span>
  );
}

export const IssueActions = createContext<{
  proxy?: () => void;
  authenticate?: () => void;
}>({});

export function IssueView({
  issue,
  children,
  primary = false,
  className = "",
}: {
  issue: IssueValue;
  children?: ReactNode;
  primary?: boolean;
  className?: string;
}) {
  const { t: tr, locale } = useLocale();
  const service = useServiceIssues();
  const actions = useContext(IssueActions);
  const description = useId();
  if (!issue) return null;
  const confirmed = issue instanceof Confirmation;
  const problem = issueOf(issue);
  if (
    !primary &&
    service.issue &&
    (problem?.source === "connection" ||
      (problem?.source === "runtime" && problem.recovery === "retryRead"))
  )
    return null;
  const progress = problem?.severity === "info";
  const severity = confirmed ? "info" : (problem?.severity ?? "error");
  const alert = severity === "error";
  const waiting = problem?.code === "connection.offline";
  const Icon = waiting
    ? WifiOff
    : progress
      ? LoaderCircle
      : alert
        ? CircleAlert
        : Info;
  return (
    <span
      className={"issue-view " + className}
      data-issue={problem?.code}
      data-severity={severity}
    >
      <span
        id={description}
        className="issue-label"
        role={alert ? "alert" : "status"}
        aria-atomic="true"
      >
        <Icon
          aria-hidden="true"
          className={progress && !waiting ? "issue-progress" : undefined}
        />
        <span>
          {confirmed
            ? tr(issue.label)
            : typeof issue === "string"
              ? tr(issue)
              : describeIssue(issue, locale)}
          {progress &&
          (problem?.recovery === "native" || problem?.recovery === "retryRead")
            ? tr(" · 正在重试…")
            : ""}
        </span>
      </span>
      {!progress &&
        actions.proxy &&
        (problem?.source === "proxy" ||
          problem?.code === "provider.disconnected" ||
          problem?.code === "provider.timeout") && (
          <button
            type="button"
            aria-describedby={description}
            onClick={actions.proxy}
          >
            {problem.source === "proxy"
              ? tr("打开代理设置")
              : tr("检查网络与代理")}
          </button>
        )}
      {!progress &&
        actions.authenticate &&
        problem?.code === "auth.provider" && (
          <button
            type="button"
            aria-describedby={description}
            onClick={actions.authenticate}
          >
            {tr("重新登录")}
          </button>
        )}
      {children}
      {!progress && problem?.diagnosticId && (
        <Diagnostic
          key={problem.diagnosticId}
          issue={problem}
          description={description}
        />
      )}
    </span>
  );
}

export class IssueBoundary extends Component<{ children: ReactNode }> {
  state = { issue: undefined as AppIssue | undefined };
  static getDerivedStateFromError() {
    return { issue: createIssue("operation.render") };
  }
  componentDidCatch() {
    this.setState({
      issue: diagnose(createIssue("operation.render"), "render"),
    });
  }
  render() {
    return this.state.issue ? (
      <IssueView issue={this.state.issue} />
    ) : (
      this.props.children
    );
  }
}
