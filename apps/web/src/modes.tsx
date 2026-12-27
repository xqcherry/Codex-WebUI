import { usePanels, usePanelData, useSlow } from "./panel-cache";
import type { ServiceTier } from "./models";
import { useLocale } from "./i18n";
import { useEffect, useLayoutEffect, useRef, useState } from "react";

import { Info, ListChecks, ShieldCheck, TriangleAlert } from "lucide-react";
import type { PermissionPreset } from "../../../packages/protocol/src/permission-preset.mts";

type Permission =
  | { kind: "inherit" }
  | { kind: "ask" }
  | { kind: "auto" }
  | { kind: "readOnly" }
  | { kind: "full"; confirmed: true }
  | { kind: "profile"; id: string; confirmed: true }
  | { kind: "command"; settings: PermissionPreset; confirmed: true };
type Profile = { id: string; description: string | null; allowed: boolean };
export type TurnOptions = {
  mode: "default" | "plan";
  readOnly: boolean;
  permission?: Permission;
  serviceTier?: ServiceTier | "inherit";
};
export const initialOptions: TurnOptions = { mode: "default", readOnly: false };
export const isReadOnlySelection = (options: TurnOptions) =>
  options.readOnly ||
  options.permission?.kind === "readOnly" ||
  (options.permission?.kind === "command" &&
    options.permission.settings.profile === ":read-only");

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
    detail: "允许编辑工作区；访问网络或工作区外需要审批",
  },
  {
    kind: "auto",
    id: ":workspace",
    label: "自动判断审批",
    detail: "使用 CLI 的原生自动审批者判断额外权限请求",
  },
  {
    kind: "full",
    id: ":danger-full-access",
    label: "完全访问",
    detail: "完全访问允许 Codex 无需审批即可访问项目外文件及网络",
  },
  {
    kind: "readOnly",
    id: ":read-only",
    label: "仅限只读",
    detail: "允许读取；编辑文件或访问网络需要审批",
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
  warm,
}: {
  warm?: () => void;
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
      : permission?.kind === "command"
        ? permission.settings.profile
        : permission && permission.kind !== "inherit"
          ? tr(presets.find((entry) => entry.kind === permission.kind)!.label)
          : options.readOnly
            ? tr("仅限只读")
            : "";
  const Icon = plan ? ListChecks : ShieldCheck;
  return (
    <button
      className="turn-control"
      onMouseEnter={warm}
      onFocus={warm}
      onTouchStart={warm}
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

function PermissionRow({
  label,
  detail,
  selected,
  disabled,
  choose,
}: {
  label: string;
  detail?: string | null;
  selected: boolean;
  disabled?: boolean;
  choose: () => void;
}) {
  return (
    <button
      aria-label={label}
      aria-description={detail || undefined}
      aria-pressed={selected}
      disabled={disabled}
      onClick={choose}
    >
      <span>{label}</span>
      {detail && <small>{detail}</small>}
    </button>
  );
}

export function TurnSettings({
  close,
  options,
  planMode,
  run,
  busy,
  apply,
  cwd,
  nativeProfiles,
  preset,
}: {
  options: TurnOptions;
  planMode: boolean;
  run?: ActiveTurn;
  busy: boolean;
  cwd: string;
  nativeProfiles: boolean;
  preset?: PermissionPreset;
  close: () => void;
  apply: (value: TurnOptions) => void;
}) {
  const { t: tr } = useLocale();
  const [value, set] = useState(options);

  const [error, setError] = useState("");
  const [confirming, confirm] = useState<Permission | undefined>(
    preset && { kind: "command", settings: preset, confirmed: true },
  );
  const [attempt, retry] = useState(0);
  const recipe =
    preset ??
    (options.permission?.kind === "command"
      ? options.permission.settings
      : undefined);
  const cache = usePanels();
  const resource = cache.resource<{
    profiles: Profile[];
    choices?: Record<string, boolean>;
  }>("permission-profiles", { cwd, preset: recipe });
  const [data, update] = usePanelData(resource.peek);
  const { profiles, choices = {} } = data ?? {};
  const slow = useSlow(!!nativeProfiles && !!cwd && !profiles && !error);
  useEffect(() => {
    setError("");
    if (!cwd || !nativeProfiles) return;
    const controller = new AbortController();
    let expiry: ReturnType<typeof setTimeout>;
    resource
      .read()
      .then((result) => {
        if (controller.signal.aborted) return;
        update(result);
        expiry = setTimeout(
          () => retry((n) => n + 1),
          resource.remaining() + 1,
        );
      })
      .catch((e) => {
        if (!controller.signal.aborted) setError(e.message);
      });
    return () => {
      clearTimeout(expiry);
      controller.abort();
    };
  }, [cache, cwd, nativeProfiles, attempt, recipe]);
  const choose = (permission?: Permission, readOnly = false) =>
    set({ ...value, permission, readOnly });
  const allowed = (profile: string) =>
    resource.fresh() &&
    profiles?.some((entry) => entry.id === profile && entry.allowed);
  function permitted(p?: Permission) {
    if (!p) return true;
    if (!resource.fresh() || !nativeProfiles || choices[p.kind] === false)
      return false;
    if (p.kind === "inherit") return true;
    if (p.kind === "command") return allowed(p.settings.profile);
    if (p.kind === "profile") return allowed(p.id);
    return allowed(presets.find((entry) => entry.kind === p.kind)!.id);
  }
  const selection = useRef<HTMLDivElement>(null);
  const cancel = useRef<HTMLButtonElement>(null);
  const previous = useRef<HTMLButtonElement | null>(null);
  const review = (permission: Permission) => {
    previous.current =
      selection.current?.querySelector<HTMLButtonElement>("button:focus") ??
      null;
    confirm(permission);
  };
  const wasReviewing = useRef(!!confirming);
  useLayoutEffect(() => {
    if (confirming) cancel.current?.focus();
    else if (wasReviewing.current) {
      const selected = selection.current?.querySelector<HTMLButtonElement>(
        '.permission-list [aria-pressed="true"]:not(:disabled)',
      );
      (previous.current ?? selected ?? cancel.current)?.focus();
      previous.current = null;
    }
    wasReviewing.current = !!confirming;
  }, [confirming]);
  const command =
    confirming?.kind === "command" ? confirming.settings : undefined;
  const risky =
    confirming &&
    (!command ||
      command.profile === ":danger-full-access" ||
      !command.profile.startsWith(":"));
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
        <small>{tr("执行中仅可追加指导，结束后可切换模式")}</small>
      </section>
    );
  const profileStatus = error ? (
    <p role="alert">
      {tr(error)}{" "}
      <button onClick={() => retry(attempt + 1)}>{tr("重试")}</button>
    </p>
  ) : nativeProfiles && (!cwd || slow) ? (
    <p role="status">
      {tr(cwd ? "正在读取 CLI 权限配置…" : "选择项目后查看 CLI 权限配置")}
    </p>
  ) : null;
  return (
    <section
      className="turn-settings turn-editor"
      role="group"
      aria-label={tr(confirming ? "确认权限更改" : "模式与权限")}
    >
      <div className="turn-body" ref={selection} hidden={!!confirming}>
        <h3>{tr("协作模式")}</h3>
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
            ? tr("Plan 先讨论需求并生成计划。切回默认模式后再发送执行要求")
            : tr("当前 CLI 未通过 Plan 模式探测，仅可使用默认模式")}
        </p>
        <h3>{tr("沙箱权限")}</h3>
        <div
          className="permission-list"
          role="group"
          aria-label={tr("沙箱权限")}
        >
          <PermissionRow
            label={tr("沿用 CLI")}
            detail={tr("使用项目的 CLI 默认权限")}
            disabled={
              nativeProfiles &&
              !!cwd &&
              (!resource.fresh() || choices.inherit === false)
            }
            selected={
              !value.readOnly &&
              (!value.permission || value.permission.kind === "inherit")
            }
            choose={() =>
              choose(nativeProfiles && cwd ? { kind: "inherit" } : undefined)
            }
          />
          {!nativeProfiles && (
            <PermissionRow
              label={tr("仅限只读")}
              selected={value.readOnly}
              choose={() => choose(undefined, true)}
            />
          )}
          {nativeProfiles &&
            presets.map(({ kind, id, label, detail }) => (
              <PermissionRow
                key={kind}
                label={tr(label)}
                detail={tr(detail)}
                selected={value.permission?.kind === kind}
                disabled={!allowed(id) || choices[kind] === false}
                choose={() =>
                  kind === "full"
                    ? review({ kind, confirmed: true })
                    : choose({ kind })
                }
              />
            ))}
          {nativeProfiles &&
            profiles
              ?.filter((p) => !p.id.startsWith(":"))
              .map((p) => (
                <PermissionRow
                  key={"profile:" + p.id}
                  label={p.id}
                  detail={p.description}
                  selected={
                    value.permission?.kind === "profile" &&
                    value.permission.id === p.id
                  }
                  disabled={
                    !resource.fresh() || !p.allowed || choices.profile === false
                  }
                  choose={() =>
                    review({ kind: "profile", id: p.id, confirmed: true })
                  }
                />
              ))}
        </div>
        {!confirming && profileStatus}
        {value.permission?.kind === "command" && (
          <PermissionPresetDetails settings={value.permission.settings} />
        )}
      </div>
      {confirming && (
        <div className="turn-body permission-review">
          <h3>
            {risky ? <TriangleAlert /> : <ShieldCheck />}
            {tr("确认权限更改")}
          </h3>
          {command ? (
            <p>{tr("确认权限预设的配置、审批策略与审核者")}</p>
          ) : (
            <strong>
              {confirming.kind === "profile" ? confirming.id : tr("完全访问")}
            </strong>
          )}
          {risky && (
            <p className="permission-warning">
              {confirming.kind === "full" ||
              command?.profile === ":danger-full-access"
                ? tr("完全访问允许 Codex 无需审批即可访问项目外文件及网络")
                : tr("自定义配置可能允许访问项目外文件或网络")}
            </p>
          )}
          {command && (
            <>
              <PermissionPresetDetails settings={command} />
              {profiles && !permitted(confirming) && (
                <p role="alert">{tr("当前项目不允许选择此权限配置")}</p>
              )}
              {profileStatus}
            </>
          )}
        </div>
      )}
      <div className="turn-footer">
        <small>
          <Info />
          {tr("权限仅应用到当前对话，不更改 CLI 默认配置")}
        </small>
        <div className="turn-actions" data-confirm={tr("确认权限更改")}>
          <button
            ref={cancel}
            onClick={() => (confirming ? confirm(undefined) : close())}
          >
            {tr("取消")}
          </button>
          {confirming ? (
            <button
              className={risky ? "solid risky" : "solid"}
              disabled={busy || !permitted(confirming)}
              onClick={() => {
                if (!permitted(confirming)) return;
                choose(confirming);
                confirm(undefined);
              }}
            >
              {tr("确认权限更改")}
            </button>
          ) : (
            <button
              className="solid"
              aria-label={tr("应用到当前对话")}
              disabled={
                busy ||
                !permitted(value.permission) ||
                (!planMode && value.mode === "plan")
              }
              onClick={() => permitted(value.permission) && apply(value)}
            >
              {tr("应用")}
            </button>
          )}
        </div>
      </div>
    </section>
  );
}

function PermissionPresetDetails({ settings }: { settings: PermissionPreset }) {
  const { t: tr } = useLocale();
  return (
    <dl className="permission-preset-details">
      <dt>{tr("权限配置")}</dt>
      <dd>
        <code>{settings.profile}</code>
      </dd>
      <dt>{tr("审批策略")}</dt>
      <dd>
        <code>
          {typeof settings.policy === "string"
            ? settings.policy
            : JSON.stringify(settings.policy, null, 2)}
        </code>
      </dd>
      <dt>{tr("审批者")}</dt>
      <dd>
        <code>{settings.reviewer}</code>
      </dd>
    </dl>
  );
}
