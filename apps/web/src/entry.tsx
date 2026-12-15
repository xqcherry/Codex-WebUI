import { useEffect, useRef, useState } from "react";
import { createRoot } from "react-dom/client";
import { Monitor, CodeXml } from "lucide-react";
import { useViewport } from "./desktop";
import { post, lock } from "./api";
import { NetworkSettings } from "./network";

import "./style.css";
function Gate() {
  useViewport();
  const [workspace, loaded] = useState<typeof import("./main") | null>();
  const App = workspace?.default;
  const [ready, set] = useState<any>(null),
    [error, fail] = useState("");
  const request = useRef<AbortController | null>(null);
  const [connecting, pending] = useState(false);
  const [retryStatus, retry] = useState(false);
  async function login(data?: object) {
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
          ? "配对已完成，但暂时无法读取工作区状态。请检查本机服务后重试。"
          : signal.aborted || error instanceof TypeError
            ? "连接本机服务失败，请检查启动器并重新获取配对码。"
            : error instanceof Error
              ? error.message
              : "连接失败，请重新配对。",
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
      set(false);
      fail("已锁定，请重新配对");
    }
    addEventListener("webui-lock", reset);
    const factor = sessionStorage.getItem("factor");
    if (factor) login({ factor });
    else set(false);
    return () => {
      removeEventListener("webui-lock", reset);
    };
  }, []);
  if (retryStatus)
    return (
      <div className="gate">
        <div className="diagnosis">
          <Monitor />
          <h2>连接工作区</h2>
          {connecting ? (
            <p role="status">正在重新连接…</p>
          ) : (
            <p role="alert">{error}</p>
          )}
          <button
            className="solid"
            disabled={connecting}
            onClick={() => login()}
          >
            重新连接
          </button>
          <button onClick={lock}>重新配对</button>
        </div>
      </div>
    );
  if (ready === null)
    return (
      <div className="gate" role="status">
        正在恢复连接…
      </div>
    );
  if (ready?.startupFault)
    return (
      <div className="gate">
        <div className="diagnosis">
          <Monitor />
          <h2>本机诊断</h2>
          <p>{ready.startupFault}</p>
          <p>请修复后重新启动服务。未开放历史、文件或执行接口。</p>
          <details>
            <summary>网络与代理</summary>
            <NetworkSettings />
          </details>
          <button onClick={() => post("logout").finally(lock)}>断开连接</button>
        </div>
      </div>
    );
  if (ready && workspace === null)
    return (
      <div className="gate">
        <div role="alert">
          工作区加载失败，请检查本机连接。
          <button onClick={() => location.reload()}>重新加载</button>
        </div>
      </div>
    );
  if (ready && !App)
    return (
      <div className="gate" role="status">
        正在打开工作区…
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
          if (!code) return fail("请输入配对码。");
          void login({ code });
        }}
      >
        <CodeXml size={34} />
        <h2>连接本机 Codex</h2>
        <p>
          在本机打开「Codex Web UI」启动器，复制配对码并粘贴到下方。配对码 60
          秒内有效，只能使用一次。
        </p>
        <details>
          <summary>没有配对码？</summary>
          <p>
            首次使用请打开程序目录中的启动器，在「安装与服务管理」中安装菜单入口。配对码过期时点击「重新获取配对码」。
          </p>
          <p>
            从源码启动时，可在项目目录运行 <code>pnpm open</code>。
          </p>
        </details>
        <input
          readOnly={connecting}
          autoFocus
          type="text"
          autoCapitalize="none"
          spellCheck={false}
          name="code"
          required
          aria-label="一次性配对码"
          placeholder="配对码"
          autoComplete="one-time-code"
          data-bwignore="true"
          data-1p-ignore="true"
          data-lpignore="true"
        />
        <small role="alert">{error}</small>
        <button className="solid" disabled={connecting}>
          {connecting ? "正在连接…" : "连接"}
        </button>
      </form>
    </div>
  );
}
createRoot(document.getElementById("root")!).render(<Gate />);
