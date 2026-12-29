import { IssueView, useIssue } from "./issue-view";
import { useLocale } from "./i18n";
import { useState, useEffect } from "react";
import { post } from "./api";

export function AccountLogout({
  refresh,
  close,
}: {
  refresh: (value: unknown) => void;
  close: () => void;
}) {
  const { t: tr } = useLocale();
  const [busy, wait] = useState(false);
  const [done, complete] = useState(false);
  const [error, warn] = useIssue();
  async function signOut() {
    wait(true);
    warn("");
    try {
      const status = await post("account-logout", { confirm: true });
      refresh(status);
      complete(true);
    } catch (e) {
      warn(e);
      // The connection may have dropped after the native operation was sent.
      // Refresh read-only state; never automatically repeat the logout.
      void post("account")
        .then(refresh)
        .catch(() => {});
    } finally {
      wait(false);
    }
  }
  return (
    <section className="defaultsPanel account-logout">
      {done ? (
        <>
          <p role="status">{tr("已退出本机 Codex 账号，WebUI 仍保持配对")}</p>
          <button className="solid" onClick={close}>
            {tr("完成")}
          </button>
        </>
      ) : (
        <>
          <p>
            {tr(
              "此操作会退出本机 Codex CLI 保存的登录，其他共用这些凭据的客户端可能需要重新登录。WebUI 配对、项目、对话和草稿不受影响",
            )}
          </p>
          <IssueView issue={error} />
          <div className="session-status-actions">
            <button autoFocus disabled={busy} onClick={close}>
              {tr("取消")}
            </button>
            <button className="solid" disabled={busy} onClick={signOut}>
              {busy ? tr("正在退出 Codex 账号") : tr("确认退出 Codex 账号")}
            </button>
          </div>
        </>
      )}
    </section>
  );
}

export function Login({ refresh }: { refresh: (value: unknown) => void }) {
  const { t: tr } = useLocale();
  const [url, set] = useState(""),
    [busy, wait] = useState(true),
    [error, warn] = useIssue();
  const [statusIssue, report, recovered] = useIssue();
  const [changing, act] = useState(false);
  useEffect(() => {
    if (changing) return;
    const c = new AbortController();
    let timer: number;
    async function read() {
      try {
        const result = await post("login", { op: "status" }, c.signal, report);
        if (c.signal.aborted) return;
        if (!result.url) {
          const a = await post("account", {}, c.signal, report);
          if (c.signal.aborted) return;
          refresh(a);
          if (url && a.loginRequired) warn("登录未完成或已过期，请重新开始");
        }
        set(result.url || "");
        if (url && result.url === url) timer = window.setTimeout(read, 2500);
      } catch (e) {
        if (!c.signal.aborted) report(e);
      } finally {
        if (!c.signal.aborted) {
          wait(false);
        }
      }
    }
    void read();
    return () => {
      c.abort();
      clearTimeout(timer);
    };
  }, [url, refresh, recovered, changing]);
  async function change() {
    act(true);
    warn("");
    try {
      const result = await post("login", { op: url ? "cancel" : "start" });
      set(result.url || "");
    } catch (e) {
      warn(e);
    } finally {
      act(false);
    }
  }
  return (
    <div className="loginFlow">
      <p>
        {tr(
          "在浏览器中登录 ChatGPT，凭据由本机 Codex CLI 管理。登录期间请保持此页面打开",
        )}
      </p>
      {url && (
        <a href={url} rel="noreferrer noopener" target="_blank">
          {tr("继续前往 OpenAI 登录")}
        </a>
      )}
      <button disabled={busy || changing} onClick={change}>
        {url ? tr("取消登录") : tr("开始登录")}
      </button>
      <IssueView issue={error ?? statusIssue} />
    </div>
  );
}
