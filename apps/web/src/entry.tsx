import { LocaleProvider, useLocale } from "./i18n";
import { useEffect, useRef, useState } from "react";
import { createRoot } from "react-dom/client";
import { Monitor, CodeXml } from "lucide-react";
import { useViewport } from "./desktop";
import { AccessDenied, post, lock } from "./api";
import { NetworkSettings } from "./network";
import { WarningsPanel } from "./warnings";

import "./style.css";
import "./session-header.css";
function Gate() {
  const { t: tr } = useLocale();
  useViewport();
  const [workspace, loaded] = useState<typeof import("./main") | null>();
  const App = workspace?.default;
  const [ready, set] = useState<any>(null),
    [error, fail] = useState("");
  const request = useRef<AbortController | null>(null);
  const [connecting, pending] = useState(false);
  const [retryStatus, retry] = useState(false);
  const [startupWarnings, showStartupWarnings] = useState(false);
  async function login(data?: {
    code?: string;
    factor?: string;
    restore?: true;
  }) {
    if (request.current) return;
    const controller = new AbortController();
    request.current = controller;
    const signal = AbortSignal.any([
      controller.signal,
      AbortSignal.timeout(15000),
    ]);
    pending(true);
    fail("");
    let paired = !data;
    try {
      if (data) {
        await post("session", data, signal);
        paired = true;
      }
      const status = await post("status", {}, signal);
      if (!controller.signal.aborted) {
        retry(false);
        set(status);
      }
    } catch (error) {
      if (controller.signal.aborted) return;
      set(false);
      retry(paired);
      fail(
        paired
          ? "工作区暂不可用，请重试"
          : data?.restore && error instanceof AccessDenied
            ? ""
            : signal.aborted || error instanceof TypeError
              ? "连接失败，请检查本机服务"
              : error instanceof Error
                ? error.message
                : "连接失败，请重新登录",
      );
    } finally {
      if (request.current === controller) {
        request.current = null;
        pending(false);
      }
    }
  }
  useEffect(() => {
    // Pairing and module loading are independent; never mount before authentication.
    import("./main").then(loaded, () => loaded(null));
    function reset() {
      request.current?.abort();
      request.current = null;
      pending(false);
      retry(false);
      showStartupWarnings(false);
      set(false);
      fail("已锁定");
    }
    addEventListener("webui-lock", reset);
    const factor = sessionStorage.getItem("factor");
    const url = new URL(location.href);
    const token = url.searchParams.get("token");
    if (token !== null) {
      url.searchParams.delete("token");
      history.replaceState(history.state, "", url);
    }
    if (token === null && !factor && !localStorage.getItem("webui-device"))
      set(false);
    else
      void login(
        token !== null
          ? { code: token }
          : { restore: true, factor: factor ?? undefined },
      );
    return () => {
      removeEventListener("webui-lock", reset);
    };
  }, []);
  if (retryStatus)
    return (
      <div className="gate">
        <div className="diagnosis">
          <Monitor />
          <h2>{tr("连接工作区")}</h2>
          {connecting ? (
            <p role="status">{tr("正在重新连接…")}</p>
          ) : (
            <p role="alert">{tr(error)}</p>
          )}
          <button
            className="solid"
            disabled={connecting}
            onClick={() => login()}
          >
            {tr("重新连接")}
          </button>
          <button onClick={lock}>{tr("重新登录")}</button>
        </div>
      </div>
    );
  if (ready === null)
    return (
      <div className="gate" role="status">
        {tr("正在恢复连接…")}
      </div>
    );
  if (ready?.startupFault)
    return (
      <div className="gate">
        <div className="diagnosis">
          <Monitor />
          <h2>{tr("本机诊断")}</h2>
          <p>{tr(ready.startupFault)}</p>
          <p>{tr("请修复后重新启动服务。未开放历史、文件或执行接口")}</p>
          <details>
            <summary>{tr("网络与代理")}</summary>
            <NetworkSettings />
          </details>
          <details onToggle={(e) => showStartupWarnings(e.currentTarget.open)}>
            <summary>{tr("CLI 警告")}</summary>
            {startupWarnings && <WarningsPanel />}
          </details>
          <button onClick={() => post("logout").finally(lock)}>
            {tr("断开连接")}
          </button>
        </div>
      </div>
    );
  if (ready && workspace === null)
    return (
      <div className="gate">
        <div role="alert">
          {tr("工作区加载失败，请检查本机连接")}{" "}
          <button onClick={() => location.reload()}>{tr("重新加载")}</button>
        </div>
      </div>
    );
  if (ready && !App)
    return (
      <div className="gate" role="status">
        {tr("正在打开工作区…")}
      </div>
    );
  return ready && App ? (
    <App profile={ready.profile} />
  ) : (
    <div className="gate">
      <form
        aria-busy={connecting}
        autoComplete="off"
        data-bwignore="true"
        onSubmit={(e) => {
          e.preventDefault();
          const code = String(new FormData(e.currentTarget).get("code")).trim();
          if (!code) return fail("请输入访问密钥");
          void login({ code });
        }}
      >
        <h2 className="pair-title">
          <CodeXml size={26} aria-hidden="true" />
          {tr("连接 Codex")}
        </h2>
        <input
          readOnly={connecting}
          autoFocus
          type="text"
          autoCapitalize="none"
          spellCheck={false}
          name="code"
          required
          aria-label={tr("访问密钥")}
          placeholder={tr("访问密钥")}
          autoComplete="one-time-code"
          data-bwignore="true"
          data-1p-ignore="true"
          data-lpignore="true"
        />
        <small role="alert">{tr(error)}</small>
        <button className="solid" disabled={connecting}>
          {connecting ? tr("正在连接…") : tr("连接")}
        </button>
      </form>
    </div>
  );
}
createRoot(document.getElementById("root")!).render(
  <LocaleProvider>
    <Gate />
  </LocaleProvider>,
);
