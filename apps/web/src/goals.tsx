import {
  Target,
  ChevronRight,
  Clock3,
  CircleCheck,
  CirclePause,
  CircleAlert,
  CirclePlay,
  Info,
  X,
  Trash2,
  Pencil,
  Play,
  Pause,
} from "lucide-react";
import { useEffect, useId, useState } from "react";
import { post } from "./api";
import { useLocale } from "./i18n";

const statuses = {
  active: "目标进行中",
  paused: "目标已暂停",
  blocked: "目标受阻",
  usageLimited: "已达使用上限",
  complete: "目标已完成",
} as const;

type Goal = {
  threadId: string;
  objective: string;
  status: keyof typeof statuses;
  timeUsedSeconds: number;
};
export type GoalEdit = {
  kind: "start" | "edit";
  objective: string;
};
export type GoalAction = GoalEdit | { kind: "pause" | "resume" | "clear" };
export type GoalRead = { goal?: Goal | null; error?: string };

export function useGoal(id: string, enabled: boolean, revision: number) {
  const [value, set] = useState<GoalRead & { id: string }>();
  useEffect(() => {
    if (!id || !enabled) return;
    const c = new AbortController();
    let reading = false;
    function refresh() {
      if (reading || document.hidden) return;
      reading = true;
      post("goal", { threadId: id }, c.signal)
        .then(({ goal }) => {
          if (!c.signal.aborted) set({ id, goal });
        })
        .catch((e) => {
          if (!c.signal.aborted)
            set((old) => ({
              id,
              goal: old?.id === id ? old.goal : undefined,
              error: e.message,
            }));
        })
        .finally(() => {
          reading = false;
        });
    }
    refresh();
    window.addEventListener("focus", refresh);
    const timeout = setInterval(refresh, 7000);
    return () => {
      c.abort();
      clearInterval(timeout);
      window.removeEventListener("focus", refresh);
    };
  }, [id, enabled, revision]);
  return id && value?.id === id ? value : { goal: id ? undefined : null };
}

function GoalStatus({ goal }: { goal: Goal }) {
  const { t: tr } = useLocale();
  const Icon = {
    active: CirclePlay,
    paused: CirclePause,
    blocked: CircleAlert,
    usageLimited: CircleAlert,
    complete: CircleCheck,
  }[goal.status];
  return (
    <strong className="goal-status" data-status={goal.status}>
      <Icon />
      {tr(statuses[goal.status])}
    </strong>
  );
}

export function GoalBadge({ goal, open }: { goal: Goal; open: () => void }) {
  return (
    <button
      className="goal-badge"
      onClick={open}
      title={goal.objective}
      aria-haspopup="dialog"
    >
      <GoalStatus goal={goal} />
      <span>{goal.objective}</span>
      <ChevronRight />
    </button>
  );
}

function duration(seconds: number, locale: string) {
  const unit = (n: number, unit: string) =>
    new Intl.NumberFormat(locale, {
      style: "unit",
      unit,
      unitDisplay: "short",
    }).format(n);
  const minutes = Math.floor(seconds / 60);
  if (!minutes) return unit(seconds, "second");
  if (minutes < 60) return unit(minutes, "minute");
  return [
    unit(Math.floor(minutes / 60), "hour"),
    minutes % 60 ? unit(minutes % 60, "minute") : "",
  ]
    .join(" ")
    .trim();
}

export function GoalPanel({
  value,
  initial,
  close,
  canWrite,
  canActivate,
  running,
  busy,
  apply,
}: {
  value: GoalRead;
  initial: string;
  close: () => void;
  canWrite: boolean;
  canActivate: boolean;
  running: boolean;
  busy: boolean;
  apply: (action: GoalAction) => void;
}) {
  const { t: tr, locale } = useLocale();
  const id = useId();
  const { goal, error } = value;
  const [view, setView] = useState<"detail" | "edit" | "clear">(
    initial === "clear" ? "clear" : initial ? "edit" : "detail",
  );
  const [draft, setDraft] = useState<string | undefined>(
    initial && !["edit", "clear"].includes(initial) ? initial : undefined,
  );
  const objective = draft ?? goal?.objective ?? "";
  const editing = goal === null || (!!goal && view === "edit");
  const clearing = !!goal && view === "clear";
  const title =
    goal === undefined
      ? "目标"
      : !goal
        ? "设置目标"
        : editing
          ? "编辑目标"
          : clearing
            ? "清除目标"
            : "当前目标";
  const disabled =
    busy ||
    !objective.trim() ||
    objective.length > 4000 ||
    !(goal ? canWrite : canActivate);
  const cancel = () => {
    if (!goal || view === "detail") return close();
    setDraft(undefined);
    setView("detail");
  };
  const pause = goal?.status === "active" && (running || !canActivate);
  const resume = goal && !running && !pause && goal.status !== "complete";
  const note = clearing
    ? "清除目标不会删除对话"
    : editing
      ? goal
        ? "保存只更新目标内容，不改变执行状态。"
        : "Codex 会持续推进目标，直到完成、暂停或受阻。"
      : pause
        ? "暂停目标不会中断当前回合。"
        : null;
  return (
    <>
      <div className="bar">
        <b data-dialog-title tabIndex={-1}>
          <Target />
          {tr(title)}
        </b>
        <button title={tr("关闭")} onClick={close}>
          <X />
        </button>
      </div>
      <section className="goal-panel">
        <div className="goal-body" key={title}>
          {error && <p role="alert">{tr(error)}</p>}
          {goal === undefined && !error && (
            <p role="status">{tr("正在读取目标…")}</p>
          )}
          {editing ? (
            <form
              id={id}
              onSubmit={(e) => {
                e.preventDefault();
                if (!disabled)
                  apply({
                    kind: goal ? "edit" : "start",
                    objective: objective.trim(),
                  });
              }}
            >
              <label htmlFor={id + "-text"}>
                {tr("你希望 Codex 完成什么？")}
              </label>
              <div className="goal-editor">
                <textarea
                  id={id + "-text"}
                  aria-label={tr("目标内容")}
                  autoFocus
                  required
                  maxLength={4000}
                  placeholder={tr("描述希望达到的最终结果…")}
                  value={objective}
                  onChange={(e) => setDraft(e.target.value)}
                />
                <small>{objective.length} / 4000</small>
              </div>
            </form>
          ) : (
            goal && (
              <>
                {clearing ? (
                  <h3>{tr("确定清除这个目标？")}</h3>
                ) : (
                  <div className="goal-summary">
                    <GoalStatus goal={goal} />
                    <small>
                      <Clock3 />
                      {tr("运行时长")} {duration(goal.timeUsedSeconds, locale)}
                    </small>
                  </div>
                )}
                <p className="goal-objective" dir="auto">
                  {goal.objective}
                </p>
              </>
            )
          )}
        </div>
        {note && (
          <small className="goal-note">
            <Info />
            {tr(note)}
          </small>
        )}
        {/* A detail button must not become a form submitter during the same click. */}
        <div key={"actions-" + title} className="goal-actions">
          {editing || clearing || !goal ? (
            <>
              <button autoFocus={clearing} onClick={cancel}>
                {tr("取消")}
              </button>
              {clearing ? (
                <button
                  className="solid goal-confirm-clear"
                  disabled={!canWrite || busy}
                  onClick={() => apply({ kind: "clear" })}
                >
                  {tr("确认清除目标")}
                </button>
              ) : (
                editing && (
                  <button
                    type="submit"
                    form={id}
                    className="solid"
                    disabled={disabled}
                  >
                    {goal ? tr("保存目标") : tr("启动目标")}
                  </button>
                )
              )}
            </>
          ) : (
            <>
              <button
                className="goal-clear"
                disabled={!canWrite || busy}
                onClick={() => setView("clear")}
              >
                <Trash2 />
                {tr("清除目标")}
              </button>
              <button
                disabled={!canWrite || busy}
                onClick={() => setView("edit")}
              >
                <Pencil />
                {tr("编辑目标")}
              </button>
              {pause && (
                <button
                  className="solid"
                  disabled={!canWrite || busy}
                  onClick={() => apply({ kind: "pause" })}
                >
                  <Pause />
                  {tr("暂停目标")}
                </button>
              )}
              {resume && (
                <button
                  className="solid"
                  disabled={!canActivate || busy}
                  onClick={() => apply({ kind: "resume" })}
                >
                  <Play />
                  {tr(goal.status === "active" ? "继续执行" : "恢复目标")}
                </button>
              )}
            </>
          )}
        </div>
      </section>
    </>
  );
}
