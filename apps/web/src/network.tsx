import { useLocale } from "./i18n";
import { useEffect, useState } from "react";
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
  source: string | null;
  online: boolean;
  pending: boolean;
  locked: boolean;
  notice?: string;
};
export type ConnectionIssue = {
  message: string;
  proxy?: boolean;
  retry?: boolean;
};
export function ConnectionNotice({
  issue,
  open,
}: {
  issue: ConnectionIssue;
  open?: () => void;
}) {
  const { t: tr } = useLocale();
  return (
    <div className="connection-notice">
      <small role={issue.retry ? "status" : "alert"}>
        {tr(issue.message)}
        {issue.retry ? tr(" · 正在重试…") : ""}
      </small>{" "}
      {issue.proxy && open && (
        <button type="button" onClick={open}>
          {tr("打开代理设置")}
        </button>
      )}
    </div>
  );
}

export function NetworkSettings({
  back,
  heading = true,
}: {
  back?: () => void;
  heading?: boolean;
}) {
  const { t: tr } = useLocale();
  const [state, set] = useState<State>();
  const [mode, setMode] = useState<Config["mode"]>("auto");
  const [address, setAddress] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  useEffect(() => {
    const stop = new AbortController();
    post("network", { op: "read" }, stop.signal).then(
      (view: State) => {
        set(view);
        setMode(view.config.mode);
        setAddress(view.config.mode === "manual" ? view.config.address : "");
      },
      () => {
        if (!stop.signal.aborted)
          setError("读取代理设置失败，请重新打开设置。");
      },
    );
    return () => stop.abort();
  }, []);
  useEffect(() => {
    if (!state || state.online || busy) return;
    const stop = new AbortController();
    const poll = setInterval(() => {
      post("network", { op: "read" }, stop.signal)
        .then((view: State) => {
          set((old) => ({
            ...view,
            notice: view.online ? undefined : old?.notice,
          }));
        })
        .catch(() => {});
    }, 1500);
    return () => {
      stop.abort();
      clearInterval(poll);
    };
  }, [state?.online, !!state, busy]);
  const config: Config = mode === "manual" ? { mode, address } : { mode };
  const dirty =
    !!state &&
    (state.config.mode !== mode ||
      (mode === "manual" &&
        state.config.mode === "manual" &&
        address !== state.config.address));
  async function update(op: "save" | "apply") {
    setBusy(true);
    setError("");
    try {
      const view = (await post(
        "network",
        op === "save" ? { op, config } : { op },
      )) as State;
      set(view);
      setMode(view.config.mode);
      setAddress(view.config.mode === "manual" ? view.config.address : "");
    } catch (e) {
      setError(
        e instanceof Error ? e.message : "更新失败，请重新读取代理设置。",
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
      {heading && <h3>{tr("网络与代理")}</h3>}
      <p className="proxy-state" role="status">
        {state?.online
          ? tr("当前生效来源：") + tr(sources[state.source ?? ""] ?? "未知")
          : tr("Codex 后台未就绪")}
        {state?.pending ? tr(" · 已保存，待应用") : ""}
      </p>
      {state?.notice && <p role="status">{tr(state.notice)}</p>}
      {error && <p role="alert">{tr(error)}</p>}
      {state?.locked && (
        <p role="alert">{tr("代理配置格式或权限异常，原文件已保留。")}</p>
      )}
      <fieldset disabled={!state || busy || state.locked}>
        <legend>{tr("代理模式")}</legend>
        <div className="proxy-options">
          <label>
            <input
              type="radio"
              checked={mode === "auto"}
              onChange={() => setMode("auto")}
            />{" "}
            {tr("自动")}
          </label>
          <label>
            <input
              type="radio"
              checked={mode === "manual"}
              onChange={() => setMode("manual")}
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
              onChange={(e) => setAddress(e.target.value)}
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
