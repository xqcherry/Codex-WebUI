import { ConfigReview, useSetting } from "./config-recovery";
import { useLocale } from "./i18n";
import { useState } from "react";
import { post } from "./api";

const sources: Record<string, string> = {
  manual: "网页手动配置",
  environment: "服务环境变量",
  desktop: "系统代理",
  none: "未配置代理",
};
type Config = { mode: "auto" } | { mode: "manual"; address: string };
type State = {
  config: Config;
  version: string;
  source: string | null;
  online: boolean;
  pending: boolean;
  locked: boolean;
  notice?: string;
};
export function NetworkSettings({ back }: { back?: () => void }) {
  const { t: tr } = useLocale();
  const [saving, setBusy] = useState(false);
  const setting = useSetting<State, { mode: Config["mode"]; address: string }>(
    "network",
    (signal, report) => post("network", { op: "read" }, signal, report),
    { pollMs: (view) => (!view.online ? 1500 : undefined), enabled: !saving },
  );
  const { data: state, review, draft } = setting;
  const mode = draft?.mode ?? state?.config.mode ?? "auto";
  const address =
    draft?.address ??
    (state?.config.mode === "manual" ? state.config.address : "");
  const busy = saving || review.blocked;
  const config: Config = mode === "manual" ? { mode, address } : { mode };
  const dirty =
    !!state &&
    (state.config.mode !== mode ||
      (mode === "manual" &&
        state.config.mode === "manual" &&
        address !== state.config.address));
  async function update(op: "save" | "apply") {
    if (!state || busy) return;
    setBusy(true);
    setting.report();
    try {
      const view: State = await post("network", {
        op,
        version: state.version,
        ...(op === "save" ? { config } : {}),
      });
      setting.saved(view);
    } catch (e) {
      setting.failed(e, (actual) =>
        op === "apply"
          ? actual.online && !actual.pending
          : actual.config.mode === config.mode &&
            (actual.config.mode !== "manual" ||
              actual.config.address === address.trim()),
      );
    } finally {
      setBusy(false);
    }
  }
  return (
    <section className="network-settings" aria-label={tr("网络与代理")}>
      {back && (
        <button type="button" onClick={back}>
          {tr("返回设置")}
        </button>
      )}
      <p className="proxy-state" role="status">
        {state?.online
          ? tr("当前生效来源：") + tr(sources[state.source ?? ""] ?? "未知")
          : tr("Codex 后台未就绪")}
        {state?.pending ? tr(" · 已保存，待应用") : ""}
      </p>
      {state?.notice && <p role="status">{tr(state.notice)}</p>}
      <ConfigReview state={review}>
        {state && (
          <small>
            {tr("当前值")}：
            {state.config.mode === "manual" ? state.config.address : tr("自动")}
          </small>
        )}
      </ConfigReview>
      {state?.locked && (
        <p role="alert">{tr("代理配置格式或权限异常，原文件已保留")}</p>
      )}
      <fieldset disabled={!state || busy || state.locked}>
        <legend>{tr("代理模式")}</legend>
        <div className="proxy-options">
          <label>
            <input
              type="radio"
              checked={mode === "auto"}
              onChange={() => setting.edit({ mode: "auto", address })}
            />{" "}
            {tr("自动")}
          </label>
          <label>
            <input
              type="radio"
              checked={mode === "manual"}
              onChange={() => setting.edit({ mode: "manual", address })}
            />{" "}
            {tr("手动代理")}
          </label>
        </div>
        {mode === "manual" && (
          <label>
            {tr("代理地址")}{" "}
            <input
              type="text"
              value={address}
              onChange={(e) => setting.edit({ mode, address: e.target.value })}
              placeholder="http://127.0.0.1:7892"
              autoComplete="off"
              spellCheck={false}
            />
          </label>
        )}
        <div className="proxy-actions">
          <button
            type="button"
            className="solid"
            disabled={!dirty || (mode === "manual" && !address.trim())}
            onClick={() => void update("save")}
          >
            {tr("保存代理")}
          </button>{" "}
          <button
            type="button"
            disabled={dirty || (state?.online && !state.pending)}
            onClick={() => void update("apply")}
          >
            {tr("应用代理")}
          </button>
        </div>
      </fieldset>
    </section>
  );
}
