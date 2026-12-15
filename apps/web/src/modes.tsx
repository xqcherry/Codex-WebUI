import { useState } from "react";
import { ListChecks, ShieldCheck } from "lucide-react";

export type TurnOptions = { mode: "default" | "plan"; readOnly: boolean };
export const initialOptions: TurnOptions = { mode: "default", readOnly: false };

type ActiveTurn = {
  mode?: string;
  model?: string;
  effort?: string;
  sandbox: string;
  policy: string;
};
export function TurnControl({
  options,
  run,
  open,
}: {
  options: TurnOptions;
  run?: ActiveTurn;
  open: () => void;
}) {
  const plan = run ? run.mode === "plan" : options.mode === "plan";
  const readOnly = run ? run.sandbox === "readOnly" : options.readOnly;
  const Icon = plan ? ListChecks : ShieldCheck;
  return (
    <button
      className="turn-control"
      aria-label="模式与权限"
      aria-haspopup="dialog"
      title="模式与权限"
      onClick={open}
    >
      <Icon />
      <span>
        {plan ? "Plan" : "默认"}
        {readOnly ? " · 只读" : ""}
      </span>
    </button>
  );
}

export function TurnSettings({
  options,
  planMode,
  run,
  busy,
  apply,
}: {
  options: TurnOptions;
  planMode: boolean;
  run?: ActiveTurn;
  busy: boolean;
  apply: (value: TurnOptions) => void;
}) {
  const [value, set] = useState(options);
  if (run)
    return (
      <section className="turn-settings">
        <b>当前轮次 · {run.mode === "plan" ? "Plan" : "默认"}</b>
        <p>{[run.model, run.effort].filter(Boolean).join(" · ")}</p>
        <p>
          {run.sandbox === "readOnly" ? "只读沙箱" : "工作区沙箱"} · 审批策略{" "}
          {run.policy}
        </p>
        <small>执行中仅可追加指导，结束后可切换模式。</small>
      </section>
    );
  return (
    <section className="turn-settings">
      <div role="group" aria-label="协作模式">
        <button
          aria-pressed={value.mode === "default"}
          onClick={() => set({ ...value, mode: "default" })}
        >
          默认
        </button>
        <button
          aria-pressed={value.mode === "plan"}
          disabled={!planMode}
          onClick={() => set({ ...value, mode: "plan" })}
        >
          Plan
        </button>
      </div>
      <p>
        {planMode
          ? "Plan 先讨论需求并生成计划。切回默认模式后再发送执行要求。"
          : "当前 CLI 未通过 Plan 模式探测，仅可使用默认模式。"}
      </p>
      <div role="group" aria-label="沙箱权限">
        <button
          aria-pressed={!value.readOnly}
          onClick={() => set({ ...value, readOnly: false })}
        >
          沿用 CLI
        </button>
        <button
          aria-pressed={value.readOnly}
          onClick={() => set({ ...value, readOnly: true })}
        >
          仅限只读
        </button>
      </div>
      <p>
        沿用本机审批策略。选择只读后，若 CLI
        未确认只读沙箱，将停止发送。实际沙箱和审批策略在执行时显示。
      </p>
      <button
        className="solid"
        disabled={busy || (!planMode && value.mode === "plan")}
        onClick={() => apply(value)}
      >
        应用到当前对话
      </button>
    </section>
  );
}
