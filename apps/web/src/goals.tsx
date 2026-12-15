import { Target } from "lucide-react";
import { useEffect, useId, useState } from "react";
import { post } from "./api";
import { useLocale } from "./i18n";

const statuses = {
  active: "目标进行中",
  paused: "目标已暂停",
  blocked: "目标受阻",
  usageLimited: "已达使用上限",
  budgetLimited: "已达目标预算",
  complete: "目标已完成",
} as const;

type Goal = {
  threadId: string;
  objective: string;
  status: keyof typeof statuses;
  tokenBudget: number | null;
  tokensUsed: number;
  timeUsedSeconds: number;
};
export type GoalEdit = {
  kind: "start" | "edit";
  objective: string;
  tokenBudget: number | null;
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

export function GoalBadge({ goal, open }: { goal: Goal; open: () => void }) {
  const { t: tr } = useLocale();
  return (
    <button className="goal-badge" onClick={open} title={goal.objective}>
      <Target size={15} />
      <strong>{tr(statuses[goal.status])}</strong>
      <span>{goal.objective}</span>
    </button>
  );
}

export function GoalPanel({
  value,
  initial,
  hasThread,
  canWrite,
  canActivate,
  running,
  busy,
  apply,
}: {
  value: GoalRead;
  initial: string;
  hasThread: boolean;
  canWrite: boolean;
  canActivate: boolean;
  running: boolean;
  busy: boolean;
  apply: (action: GoalAction) => void;
}) {
  const { t: tr } = useLocale();
  const formId = useId();
  const goal = value.goal;
  const [editor, edit] = useState<{ objective: string; budget: string }>({
    objective: initial,
    budget: "",
  });
  const [editing, showEditor] = useState(!!initial && initial !== "clear");
  const [clearing, confirmClear] = useState(initial === "clear");
  const [customizing, setCustomizing] = useState(false);
  const fields = customizing
    ? editor
    : {
        objective:
          initial && !["edit", "clear"].includes(initial)
            ? initial
            : (goal?.objective ?? ""),
        budget: goal?.tokenBudget == null ? "" : String(goal.tokenBudget),
      };
  const budget = fields.budget.trim() ? Number(fields.budget) : null;
  const validBudget =
    budget === null || (Number.isSafeInteger(budget) && budget > 0);
  return (
    <section className="goal-panel">
      {value.error && <p role="alert">{tr(value.error)}</p>}
      {goal && (
        <>
          <strong>{tr(statuses[goal.status])}</strong>
          <p className="goal-objective">{goal.objective}</p>
          <small>
            {tr("目标令牌用量")} {goal.tokensUsed.toLocaleString()}
            {goal.tokenBudget !== null &&
              " / " + goal.tokenBudget.toLocaleString()}
            {" · "}
            {tr("运行秒数")} {goal.timeUsedSeconds.toLocaleString()}
          </small>
          <div className="goal-actions">
            <button
              disabled={!canWrite || busy}
              onClick={() => showEditor((v) => !v)}
            >
              {tr("编辑目标")}
            </button>
            {goal.status === "active" && (
              <button
                disabled={!canWrite || busy}
                onClick={() => apply({ kind: "pause" })}
              >
                {tr("暂停目标")}
              </button>
            )}
            {goal.status !== "complete" &&
              !(goal.status === "active" && running) && (
                <button
                  disabled={!canActivate || busy}
                  onClick={() => apply({ kind: "resume" })}
                >
                  {tr("恢复目标")}
                </button>
              )}
            <button
              disabled={!canWrite || busy}
              onClick={() => confirmClear(true)}
            >
              {tr("清除目标")}
            </button>
          </div>
          {clearing && (
            <div className="goal-actions">
              <span>{tr("清除目标不会删除对话。")}</span>
              <button
                disabled={!canWrite || busy}
                onClick={() => {
                  confirmClear(false);
                  apply({ kind: "clear" });
                }}
              >
                {tr("确认清除目标")}
              </button>
              <button onClick={() => confirmClear(false)}>{tr("取消")}</button>
            </div>
          )}
        </>
      )}
      {!goal && hasThread && value.goal === undefined && !value.error && (
        <p role="status">{tr("正在读取目标…")}</p>
      )}
      {(value.goal === null || (goal && editing)) && (
        <form
          onSubmit={(event) => {
            event.preventDefault();
            if (
              !fields.objective.trim() ||
              !validBudget ||
              busy ||
              !(goal ? canWrite : canActivate)
            )
              return;
            apply({
              kind: goal ? "edit" : "start",
              objective: fields.objective.trim(),
              tokenBudget: budget,
            });
          }}
        >
          <label htmlFor={formId + "-objective"}>{tr("目标内容")}</label>
          <textarea
            id={formId + "-objective"}
            required
            maxLength={4000}
            rows={4}
            value={fields.objective}
            onChange={(e) => {
              setCustomizing(true);
              edit({ ...fields, objective: e.target.value });
            }}
          />
          <label htmlFor={formId + "-budget"}>
            {tr("目标令牌预算（选填）")}
          </label>
          <input
            id={formId + "-budget"}
            type="number"
            min="1"
            step="1"
            value={fields.budget}
            onChange={(e) => {
              setCustomizing(true);
              edit({ ...fields, budget: e.target.value });
            }}
          />
          <button
            className="solid"
            disabled={
              !fields.objective.trim() ||
              !validBudget ||
              busy ||
              !(goal ? canWrite : canActivate)
            }
          >
            {goal ? tr("保存目标") : tr("启动目标")}
          </button>
        </form>
      )}
      <small>
        {tr(
          "目标由 CLI 持续执行。暂停目标会阻止后续回合；要立即结束当前回合，请使用停止按钮。",
        )}
      </small>
    </section>
  );
}
