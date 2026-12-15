import { useEffect, useState } from "react";
import type {
  DiagnosticWarning,
  WarningView,
} from "../../../packages/protocol/src/warnings.mts";
import { post } from "./api";
import { CopyButton } from "./code";
import { useLocale } from "./i18n";

const hiddenKey = "codex-webui-hidden-warnings";
const limit = 320;
const kindLabels = {
  config: "配置警告",
  runtime: "运行警告",
  deprecation: "弃用提醒",
  guardian: "自动审批警告",
  mcp: "MCP 启动警告",
} as const;
const scopeLabels = {
  global: "全局警告",
  project: "项目警告",
  thread: "当前会话警告",
} as const;

function hiddenWarnings() {
  try {
    const values: unknown = JSON.parse(
      sessionStorage.getItem(hiddenKey) ?? "[]",
    );
    if (Array.isArray(values))
      return new Set<string>(
        values
          .filter((v) => typeof v === "string" && /^[a-f\d]{64}$/.test(v))
          .slice(-limit),
      );
  } catch {}
  return new Set<string>();
}

export function WarningsPanel({
  threadId,
  cwd,
  startupFault,
  back,
}: {
  threadId?: string;
  cwd?: string;
  startupFault?: string;
  back?: () => void;
}) {
  const { t, locale } = useLocale();
  const [view, show] = useState<WarningView>();
  const [revision, refresh] = useState(0);
  const [error, fail] = useState("");
  const [hidden, keep] = useState(hiddenWarnings);
  const [includeHidden, toggle] = useState(false);

  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    let reading = false;
    show(undefined);
    fail("");
    const read = async () => {
      if (reading || document.hidden) return;
      reading = true;
      try {
        const result: WarningView = await post(
          "warnings",
          { cwd, threadId },
          signal,
        );
        if (!signal.aborted) {
          show(result);
          fail("");
        }
      } catch (e) {
        if (!signal.aborted) {
          show(undefined);
          fail((e as Error).message);
        }
      } finally {
        reading = false;
      }
    };
    void read();
    const timer = setInterval(() => void read(), 4000);
    return () => {
      clearInterval(timer);
      controller.abort();
    };
  }, [cwd, threadId, revision]);

  function dismiss(row: DiagnosticWarning, restore = false) {
    const next = new Set(hidden);
    next.delete(row.id);
    if (!restore) next.add(row.id);
    const values = [...next].slice(-limit);
    keep(new Set(values));
    try {
      sessionStorage.setItem(hiddenKey, JSON.stringify(values));
    } catch {}
  }
  const rows = view?.rows.filter((row) => includeHidden || !hidden.has(row.id));
  const dismissed = view?.rows.filter((row) => hidden.has(row.id)).length ?? 0;
  return (
    <section className="defaultsPanel warningPanel">
      {back && <button onClick={back}>{t("返回设置")}</button>}
      <p>
        {t(
          "查看本次 WebUI 服务接收到的原生 CLI 警告。隐藏只影响当前浏览器标签。",
        )}
      </p>
      <div className="session-status-actions">
        <button onClick={() => refresh((n) => n + 1)}>{t("刷新警告")}</button>
        <label>
          <input
            type="checkbox"
            checked={includeHidden}
            onChange={(e) => toggle(e.target.checked)}
          />{" "}
          {t("显示已隐藏警告")} ({dismissed})
        </label>
      </div>
      {startupFault && (
        <p role="status">
          {t("最新启动诊断")} · {startupFault}
        </p>
      )}
      {view?.scopeUnavailable && (
        <p role="status">{t("暂无法核对当前会话，仅显示可核对的警告。")}</p>
      )}
      {view?.truncated && <p>{t("旧警告已按保留上限淘汰。")}</p>}
      {error && <p role="alert">{t(error)}</p>}
      {!view && !error && <p role="status">{t("正在读取 CLI 警告…")}</p>}
      {rows?.length === 0 && (
        <p role="status">{t("没有可显示的 CLI 警告。")}</p>
      )}
      {rows && rows.length > 0 && (
        <ul aria-label={t("原生 CLI 警告")}>
          {rows.map((r) => (
            <li key={r.id}>
              <details>
                <summary>
                  {t(kindLabels[r.kind])} · {r.summary}
                </summary>
                <p className="warningMeta">
                  {t(scopeLabels[r.scope])} ·{" "}
                  {new Date(r.lastSeen).toLocaleString(locale)}
                  {r.count > 1 && <> · ×{r.count}</>}
                  {r.file && (
                    <>
                      {" "}
                      · {r.file}
                      {r.line ? ":" + r.line : ""}
                    </>
                  )}
                </p>
                {r.details && <pre>{r.details}</pre>}
                <div className="session-status-actions">
                  <CopyButton
                    label="复制警告"
                    text={[r.summary, r.details].filter(Boolean).join("\n")}
                  />
                  {hidden.has(r.id) ? (
                    <button onClick={() => dismiss(r, true)}>
                      {t("恢复警告")}
                    </button>
                  ) : (
                    <button onClick={() => dismiss(r)}>{t("隐藏警告")}</button>
                  )}
                </div>
              </details>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
