import { useEffect, useState } from "react";
import { useLocale } from "./i18n";
import { executionState, labels, type ExecutionInput } from "./execution";
import { IssueView } from "./issue-view";

function Elapsed({ start, last }: { start: number; last?: number }) {
  const { t: tr } = useLocale();
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, []);
  const seconds = Math.floor((now - start) / 1000);
  if (seconds < 5) return null;
  return (
    <>
      <span className="execution-time" aria-hidden="true">
        {seconds < 60
          ? seconds + "s"
          : Math.floor(seconds / 60) +
            "m " +
            String(seconds % 60).padStart(2, "0") +
            "s"}
      </span>
      {now - (last ?? start) >= 30000 && (
        <span>{tr("本机服务已连接，正在等待输出")}</span>
      )}
    </>
  );
}

export function ExecutionStatus(props: ExecutionInput & { chat?: boolean }) {
  const { t: tr } = useLocale();
  const state = executionState(props);
  const current = state.kind === "active" ? state.activity : undefined;
  const [shown, setShown] = useState(current);
  const immediate =
    !current ||
    !!props.request ||
    current === "sending" ||
    current === "checking" ||
    !shown ||
    shown === "sending" ||
    shown === "checking" ||
    shown === "input" ||
    shown === "approval";
  useEffect(() => {
    if (current === shown) return;
    if (immediate) {
      setShown(current);
      return;
    }
    const timer = setTimeout(() => setShown(current), 220);
    return () => clearTimeout(timer);
  }, [current, shown, immediate]);

  if (state.kind === "failed" || state.kind === "retrying")
    return <IssueView issue={state.issue} className="turn-issue" />;
  const label = immediate ? current : shown;
  if (!label) return null;
  const start = props.run?.startedAtMs;
  const waiting = label === "input" || label === "approval";
  return (
    <small
      className="execution"
      data-chat={!!props.chat}
      data-waiting={waiting}
      data-generic={label === "processing"}
      data-sending={label === "sending"}
    >
      <span role="status">{tr(labels[label])}</span>
      {!waiting &&
        typeof start === "number" &&
        Number.isFinite(start) &&
        start > 0 && (
          <Elapsed
            key={start}
            start={start}
            last={props.run?.lastActivityAtMs}
          />
        )}
    </small>
  );
}
