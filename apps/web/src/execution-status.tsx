import { useEffect, useState } from "react";
import { useLocale } from "./i18n";
import { actionKind } from "./tool-groups";

type Run = {
  startedAtMs?: number;
  mode?: string;
  reviewing?: boolean;
  compacting?: boolean;
  items: Parameters<typeof actionKind>[0][];
};

function activity(run: Run) {
  if (run.compacting) return "正在压缩上下文";
  if (run.reviewing) return "正在审查代码";
  const item = run.items.findLast((i) => i.status === "inProgress");
  if (item) {
    switch (actionKind(item)) {
      case "read":
        return "正在读取文件";
      case "search":
        return "正在搜索";
      case "command":
        return "正在运行命令";
      case "change":
        return "正在修改文件";
      case "mcp":
        return "正在调用工具";
    }
  }
  return run.mode === "plan" ? "正在规划" : "正在处理";
}

function Elapsed({ start }: { start: number }) {
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, []);
  const seconds = Math.floor((now - start) / 1000);
  if (seconds < 5) return null;
  return (
    <span aria-hidden="true" className="execution-time">
      {seconds < 60
        ? seconds + "s"
        : Math.floor(seconds / 60) +
          "m " +
          String(seconds % 60).padStart(2, "0") +
          "s"}
    </span>
  );
}

export function ExecutionStatus({
  run,
  request,
  submission,
  chat,
}: {
  run?: Run;
  request?: string;
  submission?: "sending" | "accepted";
  chat?: boolean;
}) {
  const { t: tr } = useLocale();
  const sending = submission === "sending";
  const label = run
    ? activity(run)
    : sending
      ? "正在发送"
      : submission
        ? "正在处理"
        : "";
  const waiting = request === "input" ? "等待你的回答" : "等待你的确认";
  const [shown, setShown] = useState(label);
  // Skip fleeting tool transitions, but never delay an incoming request.
  useEffect(() => {
    if (label === shown) return;
    if (request || !shown || sending || shown === "正在发送") {
      setShown(label);
      return;
    }
    const timer = setTimeout(() => setShown(label), label ? 220 : 160);
    return () => clearTimeout(timer);
  }, [label, shown, request, sending]);

  if (!shown && !label) return null;
  const start = run?.startedAtMs;
  return (
    <small
      className="execution"
      data-chat={!!chat}
      data-waiting={!!request}
      data-generic={!request && shown === "正在处理"}
      data-sending={sending}
      data-ending={!label}
    >
      <span role="status">{tr(request ? waiting : shown || label)}</span>
      {!request &&
      typeof start === "number" &&
      Number.isFinite(start) &&
      start > 0 ? (
        <Elapsed key={start} start={start} />
      ) : null}
    </small>
  );
}
