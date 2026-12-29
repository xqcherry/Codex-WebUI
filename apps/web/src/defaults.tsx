import { IssueView } from "./issue-view";
import type { AppIssue } from "./issue";
import { ConfigReview, useSetting } from "./config-recovery";
import { usePanels, useSlow } from "./panel-cache";
import { useLocale } from "./i18n";
import { ChoiceMenu } from "./select";
import { useState } from "react";
import { post } from "./api";
import type { Model } from "./models";

const labels = {
  model: "模型",
  model_reasoning_effort: "推理强度",
  service_tier: "服务档位",
  approval_policy: "审批策略",
  sandbox_mode: "沙箱",
  default_permissions: "权限配置",
  approvals_reviewer: "审批者",
};
type Key = keyof typeof labels;
type Values = Record<Key, string>;
type View = {
  current: Values;
  profiles: { id: string; description: string | null; allowed: boolean }[];
  reviewers: { id: string; allowed: boolean }[];
  permissionIssue?: AppIssue;
  layer: Values;
  path: string;
  version: string;
  restore: boolean;
  disabled: boolean;
  can: {
    approval: boolean;
    sandbox: boolean;
    named: boolean;
    clearProfile: boolean;
    clearReviewer: boolean;
    serviceTier: boolean;
    fastEnabled: boolean;
    clearTier: boolean;
  };
};
type Plan = {
  expected: string;
  restore: boolean;
  changes: { key: Key; from: string; value: string }[];
};
function display(s: string) {
  switch (s) {
    case "fast":
      return "快速";
    case "default":
      return "标准";
    case "deny-requests":
      return "拒绝额外授权请求";
    case "read-only":
      return "只读";
    case "workspace-write":
      return "工作区可写";
    case "on-request":
      return "按需审批";
    case ":read-only":
      return "仅限只读";
    case ":workspace":
      return "工作区可写";
    case ":danger-full-access":
      return "完全访问";
    case "user":
      return "人工审批";
    case "auto_review":
    case "guardian_subagent":
      return "自动判断审批";
    case "never":
      return "不发起审批";
    case "granular":
      return "细粒度审批";
    default:
      return s || "继承";
  }
}
export function DefaultsPanel({
  cwd,
  models,
  permissionDefaults,
  back,
}: {
  cwd?: string;
  models: Model[];
  permissionDefaults: boolean;
  back: () => void;
}) {
  const { t: tr } = useLocale();
  const [project, scope] = useState(false);
  return (
    <section className="defaultsPanel">
      <div className="settingIndex">
        <button aria-pressed={!project} onClick={() => scope(false)}>
          {tr("全局")}
        </button>
        {cwd && (
          <button aria-pressed={project} onClick={() => scope(true)}>
            {tr("当前项目")}
          </button>
        )}
      </div>
      <Layer
        key={project ? cwd : "global"}
        cwd={project ? cwd : undefined}
        models={models}
        permissionDefaults={permissionDefaults}
      />
      <button onClick={back}>{tr("返回设置")}</button>
    </section>
  );
}
function Layer({
  cwd,
  models,
  permissionDefaults,
}: {
  cwd?: string;
  models: Model[];
  permissionDefaults: boolean;
}) {
  const { t: tr } = useLocale();
  const cache = usePanels();
  const resource = cache.resource<View>("defaults", { op: "read", cwd });
  const setting = useSetting<View, Partial<Record<Key, string | null>>>(
    resource.key,
    resource.read,
    {
      initial: resource.peek(),
      generation: cache,
      invalidate: () => cache.invalidate("defaults"),
    },
  );
  const { data: view, draft: patch = {}, review, report: warn } = setting;
  const [saving, wait] = useState(false),
    [plan, preview] = useState<Plan>(),
    [message, notify] = useState("");
  const busy = saving || review.blocked;
  const slow = useSlow(!view && !review.issue);
  async function submit(restore: boolean) {
    if (!view || busy) return;
    warn("");
    notify("");
    wait(true);
    try {
      const data = await post("defaults", {
        cwd,
        version: view.version,
        ...(restore ? { op: "restore" } : { op: "save", patch }),
        expected: plan?.expected,
      });
      if (!plan) preview({ ...data, restore });
      else {
        cache.invalidate("permission-profiles");
        preview(undefined);
        setting.saved();
        notify(
          restore
            ? "已恢复模型与推理设置，权限保持不变"
            : "已保存并核对原生配置",
        );
      }
    } catch (e) {
      cache.invalidate("defaults", "permission-profiles");
      preview(undefined);
      setting.failed(
        e,
        plan
          ? (actual) =>
              plan.changes.every(
                (change) => actual.layer[change.key] === change.value,
              )
          : undefined,
      );
    } finally {
      wait(false);
    }
  }
  const selected = patch.model || view?.current.model;
  const model = models.find((m) =>
    selected ? m.model === selected : m.default,
  );
  const options: Record<Key, string[]> = {
    model: models.map((m) => m.model),
    model_reasoning_effort: model?.efforts ?? [],
    service_tier:
      model?.fastTier && view?.can.fastEnabled
        ? ["default", "fast"]
        : ["default"],
    sandbox_mode: ["read-only"],
    approval_policy: ["deny-requests"],
    default_permissions: view?.profiles.map((p) => p.id) ?? [],
    approvals_reviewer: view?.reviewers.map((r) => r.id) ?? [],
  };
  return (
    <>
      <ConfigReview state={review}>
        {view &&
          (Object.keys(patch) as Key[]).map((key) => (
            <small key={key}>
              {tr(labels[key])}：{tr(display(view.layer[key]))} →{" "}
              {tr(display(patch[key] ?? ""))}
            </small>
          ))}
      </ConfigReview>
      {view ? (
        <>
          <code>{view.path}</code>
          <IssueView issue={view.permissionIssue} />
          {message && <p role="status">{tr(message)}</p>}
          {view.disabled && (
            <p role="alert">
              {tr("CLI 未启用此项目配置。此处仅查看，不更改项目信任")}
            </p>
          )}
          {plan ? (
            <>
              <strong>
                {plan.restore ? tr("恢复模型与推理设置") : tr("确认默认设置")}
              </strong>
              {plan.changes.map(({ key, value, from }) => (
                <div key={key}>
                  {tr(labels[key])}：{tr(display(from))} → {tr(display(value))}
                </div>
              ))}
              <p>
                {tr(
                  "写入前将备份当前文件，生效核对失败会自动回退。仅影响后续新会话，恢复模型不会放宽权限",
                )}
              </p>
              {plan.changes.some(
                ({ key }) =>
                  key === "default_permissions" || key === "approvals_reviewer",
              ) && (
                <p>
                  {tr(
                    "权限默认值会写入所选配置层，也会影响之后由其他 CLI 客户端启动的会话",
                  )}
                </p>
              )}
              {plan.changes.some(
                ({ key, value }) => key === "service_tier" && value === "fast",
              ) && (
                <p>
                  {tr(
                    "快速档位可能增加用量。此默认值也会影响随后启动的 CLI 会话",
                  )}
                </p>
              )}
              <button
                disabled={busy}
                className="solid"
                onClick={() => submit(plan.restore)}
              >
                {plan.restore ? tr("确认恢复") : tr("确认保存")}
              </button>
              <button disabled={busy} onClick={() => preview(undefined)}>
                {tr("返回编辑")}
              </button>
            </>
          ) : (
            <>
              <p>
                {tr(
                  "默认用于新会话。项目配置优先于全局；输入框中的手动选择仍优先",
                )}
              </p>
              {(Object.keys(options) as Key[])
                .filter((k) => k !== "service_tier" || view.can.serviceTier)
                .filter(
                  (k) =>
                    (permissionDefaults && view.can.named) ||
                    k === "model" ||
                    k === "model_reasoning_effort" ||
                    k === "service_tier",
                )
                .map((key) => {
                  const canClear =
                    (key === "default_permissions" && view.can.clearProfile) ||
                    (key === "approvals_reviewer" && view.can.clearReviewer) ||
                    (key === "service_tier" && view.can.clearTier);
                  const named =
                    key === "default_permissions" ||
                    key === "approvals_reviewer" ||
                    key === "service_tier";
                  const choiceKey = (value: string) =>
                    named ? "set:" + value : value;
                  return (
                    <div className="choice-field" key={key}>
                      <span>{tr(labels[key])}</span>
                      <small>
                        {tr("生效：")}
                        {tr(display(view.current[key]))}
                      </small>
                      <ChoiceMenu
                        label={tr("默认") + " " + tr(labels[key])}
                        disabled={
                          view.disabled ||
                          busy ||
                          (!canClear && !options[key].length)
                        }
                        value={
                          patch[key] === null
                            ? "clear"
                            : patch[key]
                              ? choiceKey(patch[key])
                              : ""
                        }
                        change={(value) => {
                          const next = { ...patch };
                          if (named && value === "clear") next[key] = null;
                          else if (value)
                            next[key] = named ? value.slice(4) : value;
                          else delete next[key];
                          if (key === "default_permissions" && value)
                            delete next.sandbox_mode;
                          if (key === "sandbox_mode" && value)
                            delete next.default_permissions;
                          if (key === "model")
                            delete next.model_reasoning_effort;
                          setting.edit(
                            Object.keys(next).length ? next : undefined,
                          );
                          notify("");
                          warn("");
                        }}
                        choices={[
                          [
                            "",
                            tr("保持原值 · ") + tr(display(view.layer[key])),
                          ],
                          ...(canClear
                            ? ([["clear", tr("清除此层覆盖")]] as [
                                string,
                                string,
                              ][])
                            : []),
                          ...options[key].map((v) => {
                            const profile =
                              key === "default_permissions"
                                ? view.profiles.find((p) => p.id === v)
                                : undefined;
                            return [
                              choiceKey(v),
                              tr(display(v)) +
                                (profile?.description
                                  ? " · " + profile.description
                                  : ""),
                              profile?.allowed === false ||
                                (key === "sandbox_mode" && !view.can.sandbox) ||
                                (key === "approval_policy" &&
                                  !view.can.approval) ||
                                (key === "approvals_reviewer" &&
                                  !view.reviewers.find((r) => r.id === v)
                                    ?.allowed),
                            ] as const;
                          }),
                        ]}
                      />
                    </div>
                  );
                })}
              {permissionDefaults && view.can.named && (
                <small>
                  {tr(
                    "拒绝额外授权请求会阻止沙箱外执行、规则扩展、技能授权和 MCP 交互请求",
                  )}
                </small>
              )}
              <button
                className="solid"
                disabled={busy || view.disabled || !Object.keys(patch).length}
                onClick={() => submit(false)}
              >
                {tr("预览更改")}
              </button>
              {view.restore && (
                <button
                  disabled={busy || view.disabled}
                  onClick={() => submit(true)}
                >
                  {tr("恢复上次模型设置")}
                </button>
              )}
            </>
          )}
        </>
      ) : (
        slow && <span>{tr("正在读取 CLI 配置…")}</span>
      )}
    </>
  );
}
