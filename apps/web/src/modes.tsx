import type { ServiceTier } from "./models";
import { useLocale } from "./i18n";
import { useEffect, useState } from "react";
import { post } from "./api";
import { ListChecks, ShieldCheck } from "lucide-react";

type Permission =
  | { kind: "inherit" }
  | { kind: "ask" }
  | { kind: "auto" }
  | { kind: "readOnly" }
  | { kind: "full"; confirmed: true }
  | { kind: "profile"; id: string; confirmed: true };
type Profile = { id: string; description: string | null; allowed: boolean };
export type TurnOptions = {
  mode: "default" | "plan";
  readOnly: boolean;
  permission?: Permission;
  serviceTier?: ServiceTier | "inherit";
};
export const initialOptions: TurnOptions = { mode: "default", readOnly: false };

type ActiveTurn = {
  mode?: string;
  model?: string;
  effort?: string;
  sandbox: string;
  policy: string;
  profile?: string;
  reviewer?: string;
};
const presets = [
  {
    kind: "ask",
    id: ":workspace",
    label: "请求审批",
    detail: "允许编辑工作区；访问网络或工作区外需要审批。",
  },
  {
    kind: "auto",
    id: ":workspace",
    label: "自动判断审批",
    detail: "使用 CLI 的原生自动审批者判断额外权限请求。",
  },
  {
    kind: "full",
    id: ":danger-full-access",
    label: "完全访问",
    detail: "完全访问允许 Codex 无需审批即可访问项目外文件及网络。",
  },
  {
    kind: "readOnly",
    id: ":read-only",
    label: "仅限只读",
    detail: "允许读取；编辑文件或访问网络需要审批。",
  },
] as const;

export function sandboxLabel(sandbox: string) {
  return sandbox === "dangerFullAccess"
    ? "完全访问"
    : sandbox === "readOnly"
      ? "只读沙箱"
      : "工作区沙箱";
}

export function TurnControl({
  options,
  run,
  open,
}: {
  options: TurnOptions;
  run?: ActiveTurn;
  open: () => void;
}) {
  const { t: tr } = useLocale();
  const plan = run ? run.mode === "plan" : options.mode === "plan";
  const permission = options.permission;
  const label = run
    ? run.profile && !run.profile.startsWith(":")
      ? run.profile
      : tr(sandboxLabel(run.sandbox))
    : permission?.kind === "profile"
      ? permission.id
      : permission && permission.kind !== "inherit"
        ? tr(presets.find((entry) => entry.kind === permission.kind)!.label)
        : options.readOnly
          ? tr("仅限只读")
          : "";
  const Icon = plan ? ListChecks : ShieldCheck;
  return (
    <button
      className="turn-control"
      aria-label={tr("模式与权限")}
      aria-haspopup="dialog"
      title={tr("模式与权限")}
      onClick={open}
    >
      <Icon />
      <span>
        {plan ? "Plan" : tr("默认")}
        {label && " · " + label}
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
  cwd,
  nativeProfiles,
}: {
  options: TurnOptions;
  planMode: boolean;
  run?: ActiveTurn;
  busy: boolean;
  cwd: string;
  nativeProfiles: boolean;
  apply: (value: TurnOptions) => void;
}) {
  const { t: tr } = useLocale();
  const [value, set] = useState(options);
  const [profiles, setProfiles] = useState<Profile[]>();
  const [error, setError] = useState("");
  const [confirming, confirm] = useState<Permission>();
  const [attempt, retry] = useState(0);
  useEffect(() => {
    setProfiles(undefined);
    setError("");
    if (!cwd || !nativeProfiles) return;
    const controller = new AbortController();
    post("permission-profiles", { cwd }, controller.signal)
      .then(({ profiles }) => {
        if (!controller.signal.aborted) setProfiles(profiles);
      })
      .catch((e) => {
        if (!controller.signal.aborted) setError(e.message);
      });
    return () => controller.abort();
  }, [cwd, nativeProfiles, attempt]);
  const choose = (permission?: Permission, readOnly = false) =>
    set({ ...value, permission, readOnly });
  if (run)
    return (
      <section className="turn-settings">
        <b>
          {tr("当前轮次 ·")} {run.mode === "plan" ? "Plan" : tr("默认")}
        </b>
        <p>{[run.model, run.effort].filter(Boolean).join(" · ")}</p>
        <p>
          {tr(sandboxLabel(run.sandbox))}
          {run.profile && " · " + run.profile}
          {run.reviewer === "auto_review" && " · " + tr("自动判断审批")}{" "}
          {tr("· 审批策略")} {run.policy}
        </p>
        <small>{tr("执行中仅可追加指导，结束后可切换模式。")}</small>
      </section>
    );
  return (
    <section className="turn-settings">
      <div role="group" aria-label={tr("协作模式")}>
        <button
          aria-pressed={value.mode === "default"}
          onClick={() => set({ ...value, mode: "default" })}
        >
          {tr("默认")}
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
          ? tr("Plan 先讨论需求并生成计划。切回默认模式后再发送执行要求。")
          : tr("当前 CLI 未通过 Plan 模式探测，仅可使用默认模式。")}
      </p>
      <div role="group" aria-label={tr("沙箱权限")}>
        <button
          aria-pressed={
            !value.readOnly &&
            (!value.permission || value.permission.kind === "inherit")
          }
          onClick={() =>
            choose(nativeProfiles && cwd ? { kind: "inherit" } : undefined)
          }
        >
          {tr("沿用 CLI")}
        </button>
        {!nativeProfiles && (
          <button
            aria-pressed={value.readOnly}
            onClick={() => choose(undefined, true)}
          >
            {tr("仅限只读")}
          </button>
        )}
        {nativeProfiles &&
          profiles &&
          presets.map(({ kind, id, label, detail }) => (
            <button
              key={kind}
              aria-pressed={value.permission?.kind === kind}
              disabled={!profiles.some((p) => p.id === id && p.allowed)}
              onClick={() =>
                kind === "full"
                  ? confirm({ kind, confirmed: true })
                  : choose({ kind })
              }
            >
              {tr(label)}
            </button>
          ))}
        {nativeProfiles &&
          profiles
            ?.filter((p) => !p.id.startsWith(":"))
            .map((p) => (
              <button
                key={p.id}
                title={p.description ?? undefined}
                aria-pressed={
                  value.permission?.kind === "profile" &&
                  value.permission.id === p.id
                }
                disabled={!p.allowed}
                onClick={() =>
                  confirm({ kind: "profile", id: p.id, confirmed: true })
                }
              >
                {p.id}
                {p.description && <small> · {p.description}</small>}
              </button>
            ))}
      </div>
      {value.permission &&
        value.permission.kind !== "profile" &&
        value.permission.kind !== "inherit" && (
          <p>
            {tr(
              presets.find(({ kind }) => kind === value.permission?.kind)!
                .detail,
            )}
          </p>
        )}
      {nativeProfiles && !profiles && !error && cwd && (
        <p role="status">{tr("正在读取 CLI 权限配置…")}</p>
      )}
      {nativeProfiles && !cwd && <p>{tr("选择项目后查看 CLI 权限配置。")}</p>}
      {error && (
        <p role="alert">
          {tr(error)}{" "}
          <button onClick={() => retry(attempt + 1)}>{tr("重试")}</button>
        </p>
      )}
      <p>{tr("权限仅应用到当前对话，不更改 CLI 默认配置。")}</p>
      {confirming && (
        <section role="group" aria-label={tr("确认权限更改")}>
          <p>
            {confirming.kind === "profile"
              ? tr("自定义配置可能允许访问项目外文件或网络。") +
                " " +
                confirming.id
              : tr("完全访问允许 Codex 无需审批即可访问项目外文件及网络。")}
          </p>
          <button
            onClick={() => {
              choose(confirming);
              confirm(undefined);
            }}
          >
            {tr("确认权限更改")}
          </button>
          <button autoFocus onClick={() => confirm(undefined)}>
            {tr("取消")}
          </button>
        </section>
      )}
      <button
        className="solid"
        disabled={
          busy ||
          !!confirming ||
          (!!value.permission &&
            value.permission.kind !== "inherit" &&
            !profiles) ||
          (!planMode && value.mode === "plan")
        }
        onClick={() => apply(value)}
      >
        {tr("应用到当前对话")}
      </button>
    </section>
  );
}
