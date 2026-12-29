import { IssueView, useIssue } from "./issue-view";
import { useLocale } from "./i18n";
import { useState } from "react";
import { post } from "./api";
type Version = {
  running: string;
  installed: string;
  generation: number;
  expected: string;
};
export function CliVersion({
  running,
  back,
}: {
  running?: string;
  back: () => void;
}) {
  const { t: tr } = useLocale();
  const [plan, set] = useState<Version>(),
    [busy, wait] = useState(false),
    [error, warn] = useIssue(),
    [done, notify] = useState("");
  async function inspect(expected?: string) {
    if (busy) return;
    wait(true);
    warn("");
    notify("");
    try {
      const info = await post("cli-version", { expected });
      if (!expected) set(info);
      else {
        set(undefined);
        notify(
          tr("已重连 CLI ") +
            info.version +
            tr(" · 进程代次 ") +
            info.generation,
        );
      }
    } catch (e) {
      set(undefined);
      warn(e);
    } finally {
      wait(false);
    }
  }
  return (
    <section className="defaultsPanel">
      <strong>
        {tr("运行版本 ·")} {running || tr("未连接")}
      </strong>
      <p>
        {tr(
          "CLI 由本机安装器更新。检查会重新读取安装入口并核对协议，不下载或替换程序",
        )}
      </p>
      <p>
        {tr(
          "安装新版本后需重载 CLI。仅在空闲时断开并重新连接本客户端的执行进程，保留页面和终端",
        )}
      </p>
      <IssueView issue={error} />
      {done && <p role="status">{done}</p>}
      {plan && (
        <>
          <strong>
            {tr("安装版本 ·")} {plan.installed}
          </strong>
          <p>
            {plan.installed === "?" || plan.running === "?"
              ? tr("CLI 版本未知")
              : plan.installed === plan.running
                ? tr("版本一致")
                : tr("安装版本有变化，重载后生效")}{" "}
            {tr("· 协议检查通过 · 当前代次")} {plan.generation}
          </p>
          <button
            className="solid"
            disabled={busy}
            onClick={() => inspect(plan.expected)}
          >
            {tr("确认重载 CLI")}
          </button>
        </>
      )}
      <button disabled={busy} onClick={() => inspect()}>
        {busy ? tr("正在核对…") : tr("检查已安装版本")}
      </button>
      <button onClick={back}>{tr("返回设置")}</button>
    </section>
  );
}
