import { useEffect, useState } from "react";
import { createRoot } from "react-dom/client";
import { Monitor, CodeXml } from "lucide-react";
import { useViewport } from "./desktop";
import { post, lock } from "./api";

import "./style.css";
function Gate() {
  useViewport();
  const [workspace, loaded] = useState<typeof import("./main") | null>();
  const App = workspace?.default;
  const [ready, set] = useState<any>(null),
    [error, fail] = useState("");
  function login(data: object) {
    post("session", data)
      .then(() => post("status"))
      .then(set)
      .catch((e) => {
        set(false);
        fail(e.message);
      });
  }
  useEffect(() => {
    // Pairing and module loading are independent; never mount before authentication.
    import("./main").then(loaded, () => loaded(null));
    function reset() {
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
  if (ready === null) return <div role="status">正在恢复连接…</div>;
  if (ready?.startupFault)
    return (
      <div className="gate">
        <div className="diagnosis">
          <Monitor />
          <h2>本机诊断</h2>
          <p>{ready.startupFault}</p>
          <p>请修复后重新启动服务。未开放历史、文件或执行接口。</p>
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
  if (ready && !App) return <div role="status">正在打开工作区…</div>;
  return ready && App ? (
    <App profile={ready.profile} />
  ) : (
    <div className="gate">
      <form
        autoComplete="off"
        data-bwignore="true"
        onSubmit={(e) => {
          e.preventDefault();
          login({
            code: String(new FormData(e.currentTarget).get("code")).trim(),
          });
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
        <button className="solid">连接</button>
      </form>
    </div>
  );
}
createRoot(document.getElementById("root")!).render(<Gate />);
