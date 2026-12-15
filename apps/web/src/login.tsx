import { useLocale } from "./i18n";
import { useState, useEffect } from "react";
import { post } from "./api";

export function Login({ refresh }: { refresh: (value: unknown) => void }) {
  const { t: tr } = useLocale();
  const [url, set] = useState(""),
    [busy, wait] = useState(true),
    [error, warn] = useState("");
  useEffect(() => {
    const c = new AbortController();
    let timer: number;
    async function read() {
      try {
        const result = await post("login", { op: "status" }, c.signal);
        if (c.signal.aborted) return;
        if (!result.url) {
          const a = await post("account", {}, c.signal);
          if (c.signal.aborted) return;
          refresh(a);
          if (url && a.loginRequired) warn("登录未完成或已过期，请重新开始。");
        }
        set(result.url || "");
      } catch (e) {
        if (!c.signal.aborted) warn((e as Error).message);
      } finally {
        if (!c.signal.aborted) {
          wait(false);
          if (url) timer = window.setTimeout(read, 2500);
        }
      }
    }
    void read();
    return () => {
      c.abort();
      clearTimeout(timer);
    };
  }, [url, refresh]);
  async function change() {
    wait(true);
    warn("");
    try {
      const result = await post("login", { op: url ? "cancel" : "start" });
      set(result.url || "");
    } catch (e) {
      warn((e as Error).message);
    } finally {
      wait(false);
    }
  }
  return (
    <div className="loginFlow">
      <p>
        {tr(
          "在浏览器中登录 ChatGPT，凭据由本机 Codex CLI 管理。登录期间请保持此页面打开。",
        )}
      </p>
      {url && (
        <a href={url} rel="noreferrer noopener" target="_blank">
          {tr("继续前往 OpenAI 登录")}
        </a>
      )}
      <button disabled={busy} onClick={change}>
        {url ? tr("取消登录") : tr("开始登录")}
      </button>
      {error && <p role="alert">{tr(error)}</p>}
    </div>
  );
}
