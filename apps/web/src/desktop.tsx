import { useState, useEffect } from "react";
import { Bell, AppWindow } from "lucide-react";
import { post } from "./api";
type InstallEvent = Event & { prompt: () => Promise<void> };
let install: InstallEvent | undefined;
window.addEventListener("beforeinstallprompt", (e) => {
  e.preventDefault();
  install = e as InstallEvent;
});
export function DesktopSettings() {
  const [enabled, toggle] = useState(
    localStorage.notify === "on" &&
      "Notification" in window &&
      Notification.permission === "granted",
  );
  const [info, hint] = useState("");
  async function notifications() {
    if (
      !enabled &&
      (!("Notification" in window) ||
        (await Notification.requestPermission()) !== "granted")
    ) {
      hint("系统通知未获授权，将使用页内标记。");
      return;
    }
    localStorage.notify = enabled ? "off" : "on";
    toggle(!enabled);
  }
  return (
    <>
      <button onClick={notifications}>
        <Bell />
        {enabled ? "关闭系统通知" : "开启系统通知"}
      </button>
      <button
        onClick={() => {
          if (install) {
            void install.prompt();
            install = undefined;
          } else
            hint(
              matchMedia("(display-mode: standalone)").matches
                ? "已在独立窗口中运行"
                : "可通过浏览器菜单中的「安装应用」或「添加到主屏幕」打开独立窗口。",
            );
        }}
      >
        <AppWindow />
        安装为独立窗口
      </button>
      {info && <p role="status">{info}</p>}
    </>
  );
}
export function notify(message: string) {
  if (
    !document.hasFocus() &&
    localStorage.notify === "on" &&
    "Notification" in window &&
    Notification.permission === "granted"
  ) {
    try {
      new Notification("Codex", { body: message, tag: "codex-local" });
    } catch {
      /* in-page badge remains available */
    }
  }
}
export function useDesktop(pending: number) {
  useEffect(() => {
    document.title = (pending ? "(" + pending + ") " : "") + "Codex · Local";
    return () => {
      document.title = "Codex · Local";
    };
  }, [pending]);
  useEffect(() => {
    let last = Date.now();
    function touch() {
      if (Date.now() - last < 45000) return;
      last = Date.now();
      void post("activity").catch(() => {});
    }
    addEventListener("pointerdown", touch);
    addEventListener("keydown", touch);
    return () => {
      removeEventListener("pointerdown", touch);
      removeEventListener("keydown", touch);
    };
  }, []);
}
