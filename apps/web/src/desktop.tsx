import { useLocale } from "./i18n";
import { useState, useEffect } from "react";
import { SettingRow, SettingsSection } from "./settings-layout";
import { post } from "./api";
type InstallEvent = Event & { prompt: () => Promise<void> };
let install: InstallEvent | undefined;
window.addEventListener("beforeinstallprompt", (e) => {
  e.preventDefault();
  install = e as InstallEvent;
});
const installed = () => matchMedia("(display-mode: standalone)").matches;
window.addEventListener("appinstalled", () => {
  install = undefined;
});
async function notificationWorker() {
  if (!("serviceWorker" in navigator)) return;
  const reg = await navigator.serviceWorker.register(
    "/notifications/worker.js",
    { scope: "/notifications/" },
  );
  if (reg.active) return reg;
  const worker = reg.installing ?? reg.waiting;
  if (!worker) return;
  return new Promise<ServiceWorkerRegistration | undefined>((resolve) => {
    function check() {
      if (worker!.state === "activated" || worker!.state === "redundant") {
        worker!.removeEventListener("statechange", check);
        resolve(reg.active ? reg : undefined);
      }
    }
    worker!.addEventListener("statechange", check);
    check();
  });
}
export function DesktopSettings() {
  const { t: tr } = useLocale();
  const [enabled, toggle] = useState(
    localStorage.notify === "on" &&
      "Notification" in window &&
      Notification.permission === "granted",
  );
  const [info, hint] = useState("");
  const [standalone, markInstalled] = useState(installed);
  useEffect(() => {
    function installedNow() {
      markInstalled(true);
      hint("安装完成，可从应用列表启动。");
    }
    window.addEventListener("appinstalled", installedNow);
    return () => window.removeEventListener("appinstalled", installedNow);
  }, []);
  async function notifications() {
    try {
      if (
        !enabled &&
        (!("Notification" in window) ||
          (await Notification.requestPermission()) !== "granted")
      ) {
        hint("系统通知未获授权，将使用页内标记。");
        return;
      }
      localStorage.notify = enabled ? "off" : "on";
      if (!enabled) void notificationWorker().catch(() => {});
      hint(enabled ? "系统通知已关闭" : "已开启，仅在后台提示任务状态。");
      toggle(!enabled);
    } catch {
      hint("系统通知不可用，将使用页内标记。");
    }
  }
  async function installApp() {
    if (!install) {
      hint("可通过浏览器菜单中的「安装应用」或「添加到主屏幕」打开独立窗口。");
      return;
    }
    const prompt = install;
    install = undefined;
    try {
      await prompt.prompt();
    } catch {
      hint("请使用浏览器菜单安装此应用。");
    }
  }
  return (
    <>
      <SettingsSection title={tr("通知")}>
        <SettingRow
          label={tr("系统通知")}
          description={tr("应用在后台时提示任务结果和待审批事项")}
        >
          <button aria-pressed={enabled} onClick={notifications}>
            {enabled ? tr("关闭系统通知") : tr("开启系统通知")}
          </button>
        </SettingRow>
        {info && <p role="status">{tr(info)}</p>}
      </SettingsSection>
      <SettingsSection title={tr("桌面集成")}>
        <SettingRow
          label={tr("独立窗口")}
          description={tr("从系统应用列表启动 Codex Web UI")}
        >
          <button onClick={installApp} disabled={standalone}>
            {standalone ? tr("已在独立窗口中运行") : tr("安装为独立窗口")}
          </button>
        </SettingRow>
      </SettingsSection>
    </>
  );
}
export function notify(message: string, approval = false) {
  if (
    !document.hasFocus() &&
    localStorage.notify === "on" &&
    "Notification" in window &&
    Notification.permission === "granted"
  ) {
    try {
      const notice = new Notification("Codex", {
        body: message,
        tag: approval ? "codex-approval" : "codex-result",
      });
      notice.onclick = () => {
        window.focus();
        notice.close();
      };
    } catch {
      void notificationWorker()
        .then((reg) => {
          if (!reg || document.hasFocus() || localStorage.notify !== "on")
            return;
          return reg.showNotification("Codex", {
            body: message,
            tag: approval ? "codex-approval" : "codex-result",
          });
        })
        .catch(() => {});
    }
  }
}
export function useDesktop(pending: number) {
  useEffect(() => {
    if ("setAppBadge" in navigator && "clearAppBadge" in navigator) {
      void (
        pending ? navigator.setAppBadge(pending) : navigator.clearAppBadge()
      ).catch(() => {});
    }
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
      if ("clearAppBadge" in navigator)
        void navigator.clearAppBadge().catch(() => {});
      removeEventListener("pointerdown", touch);
      removeEventListener("keydown", touch);
    };
  }, []);
}

// The visual viewport can shrink without a layout resize (mobile keyboards).
// Keep browser pinch-zoom independent from the application's viewport.
export function useViewport() {
  useEffect(() => {
    const viewport = window.visualViewport;
    if (!viewport) return;
    const root = document.documentElement;
    function sync() {
      if (!viewport || viewport.scale !== 1) return;
      root.style.setProperty(
        "--visible-height",
        Math.round(viewport.height) + "px",
      );
      root.style.setProperty(
        "--visible-top",
        Math.round(viewport.offsetTop) + "px",
      );
      root.toggleAttribute("data-short", viewport.height < 500);
    }
    sync();
    viewport.addEventListener("resize", sync);
    viewport.addEventListener("scroll", sync);
    return () => {
      viewport.removeEventListener("resize", sync);
      viewport.removeEventListener("scroll", sync);
      root.style.removeProperty("--visible-height");
      root.style.removeProperty("--visible-top");
      root.removeAttribute("data-short");
    };
  }, []);
}
