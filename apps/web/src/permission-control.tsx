import { useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import {
  BookOpen,
  Check,
  ChevronDown,
  ShieldCheck,
  SlidersHorizontal,
  Sparkles,
  SquareTerminal,
  TriangleAlert,
  X,
  type LucideIcon,
} from "lucide-react";
import type { PermissionPreset } from "../../../packages/protocol/src/permission-preset.mts";
import { useLocale } from "./i18n";
import { usePanels } from "./panel-cache";
import { useProfileResource, useProfiles } from "./permission-profiles";
import { anchorPopover } from "./popover";
import {
  sandboxLabel,
  type ActiveTurn,
  type PendingPermission,
  type PermissionSelection,
} from "./turn-options";

const choices = {
  inherit: [SquareTerminal, "沿用 CLI", "使用项目默认权限"],
  readOnly: [BookOpen, "仅限只读", "编辑或联网前需审批"],
  ask: [ShieldCheck, "请求审批", "可编辑工作区，额外访问需审批"],
  auto: [Sparkles, "自动判断审批", "由 CLI 评估额外权限请求"],
  full: [TriangleAlert, "完全访问", "无需审批即可访问项目外文件和网络"],
} as const;

export type PermissionRequest = { preset?: PermissionPreset };
type Props = {
  selection: PermissionSelection;
  run?: ActiveTurn;
  cwd: string;
  native: boolean;
  locked: boolean;
  modalOpen: boolean;
  request?: PermissionRequest;
  onSelect: (selection: PermissionSelection) => void;
};

export function PermissionControl({
  selection,
  run,
  cwd,
  native,
  locked,
  modalOpen,
  request,
  onSelect,
}: Props) {
  const { t: tr } = useLocale();
  const id = useId();
  const trigger = useRef<HTMLButtonElement>(null);
  const panel = useRef<HTMLDivElement>(null);
  const previous = useRef(request);
  const cache = usePanels();
  const running = !!run;
  const [opened, open] = useState<PermissionRequest>();
  const permission = selection.permission;
  const preset =
    opened?.preset ??
    (permission?.kind === "command" ? permission.settings : undefined);
  const resource = useProfileResource(native && !run ? cwd : "", preset);
  const label = run
    ? run.profile && !run.profile.startsWith(":")
      ? run.profile
      : tr(sandboxLabel(run.sandbox))
    : permission?.kind === "profile"
      ? permission.id
      : permission?.kind === "command"
        ? permission.settings.profile
        : tr(
            choices[
              permission?.kind ?? (selection.readOnly ? "readOnly" : "inherit")
            ][1],
          );
  const full = run
    ? run.sandbox === "dangerFullAccess"
    : permission?.kind === "full" ||
      (permission?.kind === "command" &&
        permission.settings.profile === ":danger-full-access");
  const Icon = full ? TriangleAlert : ShieldCheck;

  // A preset can originate inside a modal. Open only after that dialog closes.
  useEffect(() => {
    if (modalOpen || !request || request === previous.current) return;
    previous.current = request;
    open(request);
  }, [request, modalOpen]);
  useLayoutEffect(() => {
    open(undefined);
  }, [cache, modalOpen]);
  useLayoutEffect(() => {
    if (!running) open(undefined);
  }, [running]);
  useLayoutEffect(() => {
    if (!opened) return;
    const popup = panel.current!;
    popup.showPopover();
    const detach = anchorPopover(trigger.current!, popup, 360, true, {
      sheetBelow: 540,
      align: "center",
    });
    const focus =
      popup.querySelector<HTMLElement>("[data-cancel]") ??
      popup.querySelector<HTMLElement>("[aria-pressed=true]:enabled") ??
      popup.querySelector<HTMLElement>(".permission-option:enabled") ??
      popup;
    focus.focus({ preventScroll: true });
    return () => {
      detach();
      if (popup.matches(":popover-open")) popup.hidePopover();
    };
  }, [opened]);
  function close() {
    open(undefined);
    trigger.current?.focus({ preventScroll: true });
  }
  return (
    <>
      <button
        type="button"
        ref={trigger}
        className="permission-trigger"
        data-full={full}
        aria-label={tr("权限")}
        aria-description={label}
        title={tr("权限") + " · " + label}
        aria-haspopup="dialog"
        aria-expanded={!!opened}
        aria-controls={id}
        popoverTarget={id}
        {...(native && cwd && !run ? resource.intent : {})}
        onClick={(event) => {
          event.preventDefault();
          opened ? close() : open({});
        }}
      >
        <Icon aria-hidden />
        <span>{label}</span>
        <ChevronDown aria-hidden />
      </button>
      {createPortal(
        <div
          ref={panel}
          id={id}
          popover="auto"
          role="dialog"
          tabIndex={-1}
          aria-label={tr("权限")}
          className="permission-popover"
          onToggle={(e) => {
            if (!e.currentTarget.matches(":popover-open")) open(undefined);
          }}
          onKeyDown={(e) => {
            if (e.key === "Escape") {
              e.preventDefault();
              e.stopPropagation();
              close();
            }
          }}
        >
          {opened && (
            <div className="permission-scroll">
              <div className="bar permission-heading">
                <b>{tr("权限")}</b>
                <small>{tr(run ? "执行中" : "仅当前对话")}</small>
                <button aria-label={tr("关闭")} onClick={close}>
                  <X />
                </button>
              </div>
              {run ? (
                <ActiveDetails run={run} />
              ) : (
                <PermissionPanel
                  key={resource.key}
                  {...{ selection, native, cwd, locked, resource }}
                  preset={opened.preset}
                  onSelect={(value) => {
                    onSelect(value);
                    close();
                  }}
                />
              )}
            </div>
          )}
        </div>,
        document.body,
      )}
    </>
  );
}

function ActiveDetails({ run }: { run: ActiveTurn }) {
  const { t: tr } = useLocale();
  const fields = [
    [tr("协作模式"), run.mode === "plan" ? "Plan" : tr("默认")],
    [tr("模型"), [run.model, run.effort].filter(Boolean).join(" · ")],
    [tr("沙箱权限"), tr(sandboxLabel(run.sandbox))],
    [tr("权限配置"), run.profile],
    [tr("审批策略"), run.policy],
    [
      tr("审批者"),
      run.reviewer === "auto_review" ? tr("自动判断审批") : run.reviewer,
    ],
  ];
  return (
    <div className="permission-current">
      {fields.map(
        ([name, value]) =>
          value && (
            <div key={name}>
              <span>{name}</span>
              {value}
            </div>
          ),
      )}
      <small>{tr("本轮结束后可更改权限")}</small>
    </div>
  );
}

function PermissionOption({
  icon: Icon,
  label,
  detail,
  selected,
  disabled,
  choose,
  warning,
}: {
  icon: LucideIcon;
  label: string;
  detail?: string | null;
  selected: boolean;
  disabled: boolean;
  choose: () => void;
  warning?: boolean;
}) {
  const { t: tr } = useLocale();
  return (
    <button
      className="permission-option"
      aria-pressed={selected}
      aria-label={label}
      aria-description={detail || undefined}
      disabled={disabled}
      data-warning={warning}
      title={disabled ? tr("当前不可用") : undefined}
      onClick={choose}
    >
      <Icon aria-hidden />
      <span>
        {label}
        {detail && <small>{detail}</small>}
      </span>
      {selected && <Check className="permission-check" aria-hidden />}
    </button>
  );
}

function PermissionPanel({
  selection,
  native,
  cwd,
  locked,
  resource,
  preset,
  onSelect,
}: Pick<Props, "selection" | "native" | "cwd" | "locked" | "onSelect"> &
  PermissionRequest & {
    resource: ReturnType<typeof useProfileResource>;
  }) {
  const { t: tr } = useLocale();
  const { data, loading, error, retry, permitted } = useProfiles(
    resource,
    native && !!cwd,
  );
  const [pending, review] = useState<PendingPermission | undefined>(
    preset && { kind: "command", settings: preset },
  );
  const list = useRef<HTMLDivElement>(null);
  const cancel = useRef<HTMLButtonElement>(null);
  const previous = useRef<HTMLElement | null>(null);
  const reviewing = useRef(!!pending);
  useLayoutEffect(() => {
    if (pending) cancel.current?.focus({ preventScroll: true });
    else if (reviewing.current) {
      const target =
        previous.current ??
        list.current?.querySelector<HTMLElement>(
          '[aria-pressed="true"]:enabled',
        );
      (target ?? list.current)?.focus({ preventScroll: true });
      previous.current = null;
    }
    reviewing.current = !!pending;
  }, [pending]);
  const { permission, readOnly } = selection;
  const selected = permission?.kind ?? (readOnly ? "readOnly" : "inherit");
  const status = error ? (
    <p role="alert">
      {tr(error)} <button onClick={retry}>{tr("重试")}</button>
    </p>
  ) : native && (!cwd || loading) ? (
    <p role="status">
      {tr(cwd ? "正在读取 CLI 权限配置…" : "选择项目后查看 CLI 权限配置")}
    </p>
  ) : null;

  function builtin(kind: keyof typeof choices) {
    const [icon, label, detail] = choices[kind];
    const legacy = !native || (!cwd && kind === "inherit");
    const disabled = locked || (!legacy && !permitted({ kind }));
    return (
      <PermissionOption
        key={kind}
        icon={icon}
        label={tr(label)}
        detail={tr(detail)}
        selected={selected === kind}
        disabled={disabled}
        warning={kind === "full"}
        choose={() => {
          if (disabled || (!legacy && !permitted({ kind }))) return;
          if (kind === "full") review({ kind });
          else
            onSelect({
              permission: legacy ? undefined : { kind },
              readOnly: legacy && kind === "readOnly",
            });
        }}
      />
    );
  }

  const command = pending?.kind === "command" ? pending.settings : undefined;
  const risky =
    !command ||
    command.profile === ":danger-full-access" ||
    !command.profile.startsWith(":");
  return (
    <>
      <div hidden={!!pending}>
        <div
          className="permission-list"
          role="group"
          aria-label={tr("沙箱权限")}
          ref={list}
          tabIndex={-1}
          onClickCapture={(e) => {
            previous.current = (e.target as Element).closest("button");
          }}
          onKeyDown={(e) => {
            if (e.key !== "ArrowDown" && e.key !== "ArrowUp") return;
            e.preventDefault();
            const rows = Array.from(
              e.currentTarget.querySelectorAll<HTMLButtonElement>(
                "button:enabled",
              ),
            );
            const i = rows.indexOf(document.activeElement as HTMLButtonElement);
            rows[
              (i + (e.key === "ArrowDown" ? 1 : -1) + rows.length) % rows.length
            ]?.focus();
          }}
        >
          {builtin("inherit")}
          {builtin("readOnly")}
          {native && (
            <>
              {builtin("ask")}
              {builtin("auto")}
              {data?.profiles
                .filter((p) => !p.id.startsWith(":"))
                .map((p) => (
                  <PermissionOption
                    key={p.id}
                    icon={SlidersHorizontal}
                    label={p.id}
                    detail={p.description}
                    selected={
                      permission?.kind === "profile" && permission.id === p.id
                    }
                    disabled={
                      locked || !permitted({ kind: "profile", id: p.id })
                    }
                    choose={() => review({ kind: "profile", id: p.id })}
                  />
                ))}
              <hr />
              {builtin("full")}
            </>
          )}
        </div>
        {!pending && status}
        {permission?.kind === "command" && (
          <PermissionPresetDetails settings={permission.settings} />
        )}
      </div>
      {pending && (
        <section
          className="permission-review"
          role="group"
          aria-label={tr("确认权限更改")}
        >
          <b>
            {pending.kind === "full" ? tr("确认完全访问") : tr("确认权限更改")}
          </b>
          {pending.kind === "profile" && <p>{pending.id}</p>}
          {risky && (
            <p className="permission-warning">
              {tr(
                pending.kind === "full" ||
                  command?.profile === ":danger-full-access"
                  ? "完全访问允许 Codex 无需审批即可访问项目外文件及网络"
                  : "自定义配置可能允许访问项目外文件或网络",
              )}
            </p>
          )}
          {command && <PermissionPresetDetails settings={command} />}
          {data && !permitted(pending) && (
            <p role="alert">{tr("当前项目不允许选择此权限配置")}</p>
          )}
          {status}
          <small>{tr("权限仅应用到当前对话，不更改 CLI 默认配置")}</small>
          <div className="permission-actions">
            <button data-cancel ref={cancel} onClick={() => review(undefined)}>
              {tr("取消")}
            </button>
            <button
              className={risky ? "solid risky" : "solid"}
              disabled={locked || !permitted(pending)}
              onClick={() => {
                if (!locked && permitted(pending))
                  onSelect({
                    permission: { ...pending, confirmed: true },
                    readOnly: false,
                  });
              }}
            >
              {tr("确认权限更改")}
            </button>
          </div>
        </section>
      )}
    </>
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
