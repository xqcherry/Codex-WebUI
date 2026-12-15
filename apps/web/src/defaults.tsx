import { useLocale } from "./i18n";
import { ChoiceMenu } from "./select";
import { useState, useEffect } from "react";
import { post } from "./api";
import type { Model } from "./models";

const labels = {
  model: "模型",
  model_reasoning_effort: "推理强度",
  approval_policy: "审批策略",
  sandbox_mode: "沙箱",
};
type Key = keyof typeof labels;
type Values = Record<Key, string>;
type View = {
  current: Values;
  profileId?: string;
  reviewer?: string;
  layer: Values;
  path: string;
  version: string;
  restore: boolean;
  disabled: boolean;
  can: { approval: boolean; sandbox: boolean };
};
type Plan = {
  expected: string;
  restore: boolean;
  changes: { key: Key; from: string; value: string }[];
};
function display(s: string) {
  switch (s) {
    case "deny-requests":
      return "拒绝额外授权请求";
    case "read-only":
      return "只读";
    case "workspace-write":
      return "工作区可写";
    case "on-request":
      return "按需审批";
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
  back,
}: {
  cwd?: string;
  models: Model[];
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
      />
      <button onClick={back}>{tr("返回设置")}</button>
    </section>
  );
}
function Layer({ cwd, models }: { cwd?: string; models: Model[] }) {
  const { t: tr } = useLocale();
  const [view, show] = useState<View>(),
    [patch, edit] = useState<Partial<Values>>({}),
    [error, warn] = useState(""),
    [busy, wait] = useState(false),
    [plan, preview] = useState<Plan>(),
    [revision, refresh] = useState(0),
    [message, notify] = useState("");
  useEffect(() => {
    const c = new AbortController();
    post("defaults", { op: "read", cwd }, c.signal)
      .then((data) => {
        if (!c.signal.aborted) show(data);
      })
      .catch((e) => {
        if (!c.signal.aborted) warn(e.message);
      });
    return () => c.abort();
  }, [cwd, revision]);
  function reset() {
    show(undefined);
    preview(undefined);
    edit({});
    warn("");
    refresh((n) => n + 1);
  }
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
        reset();
        notify(
          restore
            ? "已恢复模型与推理设置，权限保持不变。"
            : "已保存并核对原生配置。",
        );
      }
    } catch (e) {
      preview(undefined);
      warn((e as Error).message);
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
    sandbox_mode: view?.can.sandbox ? ["read-only"] : [],
    approval_policy: view?.can.approval ? ["deny-requests"] : [],
  };
  return (
    <>
      {error && <p role="alert">{tr(error)}</p>}
      {view ? (
        <>
          <code>{view.path}</code>
          {message && <p role="status">{tr(message)}</p>}
          {view.disabled && (
            <p role="alert">
              {tr("CLI 未启用此项目配置。此处仅查看，不更改项目信任。")}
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
                  "写入前将备份当前文件，生效核对失败会自动回退。仅影响后续新会话，恢复模型不会放宽权限。",
                )}
              </p>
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
                  "默认用于新会话。项目配置优先于全局；输入框中的手动选择仍优先。",
                )}
              </p>
              {view.profileId && (
                <p>
                  {tr("生效权限配置")}：<code>{view.profileId}</code>
                </p>
              )}
              {view.reviewer && (
                <p>
                  {tr("生效审批者")}：<code>{view.reviewer}</code>
                </p>
              )}
              {(Object.keys(options) as Key[]).map((key) => (
                <div className="choice-field" key={key}>
                  <span>{tr(labels[key])}</span>
                  <small>
                    {tr("生效：")}
                    {tr(display(view.current[key]))}
                  </small>
                  <ChoiceMenu
                    label={tr("默认") + " " + tr(labels[key])}
                    disabled={view.disabled || busy || !options[key].length}
                    value={patch[key] || ""}
                    change={(value) => {
                      const next = { ...patch };
                      if (value) next[key] = value;
                      else delete next[key];
                      if (key === "model") delete next.model_reasoning_effort;
                      edit(next);
                      notify("");
                      warn("");
                    }}
                    choices={[
                      ["", tr("保持原值 · ") + tr(display(view.layer[key]))],
                      ...options[key].map((v) => [v, tr(display(v))] as const),
                    ]}
                  />
                </div>
              ))}
              <small>
                {tr(
                  "只允许收紧权限。拒绝额外授权请求会阻止沙箱外执行、规则扩展、技能授权和 MCP 交互请求。",
                )}
              </small>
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
        !error && <span>{tr("正在读取 CLI 配置…")}</span>
      )}
      {!plan && (
        <button
          disabled={busy}
          onClick={() => {
            notify("");
            reset();
          }}
        >
          {tr("重新读取")}
        </button>
      )}
    </>
  );
}
