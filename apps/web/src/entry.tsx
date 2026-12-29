import { ConfigDrafts } from "./config-recovery";
import { AppError, createIssue, readIssue } from "./issue";
import { recoverRead } from "./recovery";
import {
  IssueBoundary,
  IssueProvider,
  IssueView,
  useIssue,
  useResource,
  useServiceIssues,
} from "./issue-view";
import { LocaleProvider, useLocale } from "./i18n";
import { useEffect, useRef, useState } from "react";
import { createRoot } from "react-dom/client";
import { Monitor, CodeXml } from "lucide-react";
import { useViewport } from "./desktop";
import { AccessDenied, post, lock, logout } from "./api";
import { NetworkSettings } from "./network";
import { WarningsPanel } from "./warnings";

import "./style.css";
import "./session-header.css";
function Gate() {
  const { t: tr } = useLocale();
  useViewport();
  const { data: workspace, issue: bundleIssue } = useResource(
    "workspace",
    (signal, report) =>
      recoverRead(
        () =>
          import("./main").catch((cause) => {
            throw new AppError("connection.workspace", { cause });
          }),
        signal,
        report,
      ),
  );
  const App = workspace?.default;
  const [ready, set] = useState<any>(null);
  const [error, fail, recovered] = useIssue();
  const { report: service } = useServiceIssues();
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
      const status = await post("status", {}, controller.signal, fail);
      if (!controller.signal.aborted) {
        retry(false);
        set(status);
      }
    } catch (error) {
      if (controller.signal.aborted) return;
      set(false);
      retry(paired);
      if (!(data?.restore && error instanceof AccessDenied)) fail(error);
    } finally {
      if (request.current === controller) {
        request.current = null;
        pending(false);
      }
    }
  }
  useEffect(() => {
    // Pairing and module loading are independent; never mount before authentication.
    function reset(event: Event) {
      request.current?.abort();
      request.current = null;
      pending(false);
      service();
      retry(false);
      showStartupWarnings(false);
      set(false);
      fail(readIssue((event as CustomEvent).detail) ?? "已锁定");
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
      request.current?.abort();
      removeEventListener("webui-lock", reset);
    };
  }, []);
  useEffect(() => {
    if (recovered && retryStatus) void login();
  }, [recovered]);
  if (retryStatus)
    return (
      <div className="gate">
        <div className="diagnosis">
          <Monitor />
          <h2>{tr("连接工作区")}</h2>
          {connecting && !error && <p role="status">{tr("正在重新连接…")}</p>}
          <IssueView issue={error} primary />
          <button onClick={lock}>{tr("重新登录")}</button>
        </div>
      </div>
    );
  if (ready === null)
    return (
      <div className="gate" role="status">
        {error ? <IssueView issue={error} primary /> : tr("正在恢复连接…")}
      </div>
    );
  if (ready?.startupFault || (ready?.attempt === -1 && ready?.startupIssue))
    return (
      <div className="gate">
        <div className="diagnosis">
          <Monitor />
          <h2>{tr("本机诊断")}</h2>
          <IssueView
            issue={
              readIssue(ready.startupIssue) ?? createIssue("runtime.setup")
            }
            primary
          />
          <p>{tr("请修复后重新启动服务。未开放历史、文件或执行接口")}</p>
          <details>
            <summary>{tr("网络与代理")}</summary>
            <NetworkSettings />
          </details>
          <details onToggle={(e) => showStartupWarnings(e.currentTarget.open)}>
            <summary>{tr("CLI 警告")}</summary>
            {startupWarnings && <WarningsPanel />}
          </details>
          <button onClick={logout}>{tr("断开连接")}</button>
        </div>
      </div>
    );
  if (ready && bundleIssue)
    return (
      <div className="gate">
        <IssueView issue={bundleIssue} primary />
      </div>
    );
  if (ready && !App)
    return (
      <div className="gate" role="status">
        {tr("正在打开工作区…")}
      </div>
    );
  return ready && App ? (
    <ConfigDrafts>
      <App profile={ready.profile} />
    </ConfigDrafts>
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
        <IssueView issue={error} primary />
        <button className="solid" disabled={connecting}>
          {connecting ? tr("正在连接…") : tr("连接")}
        </button>
      </form>
    </div>
  );
}
createRoot(document.getElementById("root")!, {
  // Local boundaries record only the issue identity, not an exception
  // containing component props, source URLs or a native stack.
  onCaughtError: () => {},
}).render(
  <LocaleProvider>
    <IssueProvider>
      <IssueBoundary>
        <Gate />
      </IssueBoundary>
    </IssueProvider>
  </LocaleProvider>,
);
