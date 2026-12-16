import { useEffect, useState } from "react";
import type {
  DiagnosticWarning,
  WarningView,
} from "../../../packages/protocol/src/warnings.mts";
import { post } from "./api";
import * as Dropdown from "@radix-ui/react-dropdown-menu";
import {
  CircleCheck,
  TriangleAlert,
  MoreHorizontal,
  RefreshCw,
  EyeOff,
} from "lucide-react";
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
  const [notice, notify] = useState("");
  useEffect(() => {
    if (!notice) return;
    const timer = setTimeout(() => notify(""), 2200);
    return () => clearTimeout(timer);
  }, [notice]);
  async function copy(row: DiagnosticWarning) {
    try {
      await navigator.clipboard.writeText(
        [row.summary, row.details].filter(Boolean).join("\n"),
      );
      notify("已复制");
    } catch {
      notify("复制失败，请手动选择");
    }
  }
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
      <div className="warning-toolbar">
        {!!rows?.length && (
          <span>
            {t("警告")} · {rows?.length}
          </span>
        )}
        <span role="status">{t(notice)}</span>
        <button
          aria-label={t("刷新警告")}
          title={t("刷新警告")}
          onClick={() => refresh((n) => n + 1)}
        >
          <RefreshCw />
        </button>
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
        <div className="warning-empty" role="status">
          {dismissed ? <EyeOff /> : <CircleCheck />}
          {t(dismissed ? "警告已全部隐藏" : "暂无警告")}
        </div>
      )}
      {!!rows?.length && (
        <ul aria-label={t("原生 CLI 警告")}>
          {rows.map((r) => (
            <li key={r.id}>
              <TriangleAlert aria-hidden="true" />
              <details>
                <summary>
                  <strong>
                    {t(kindLabels[r.kind])}
                    {r.count > 1 && <> ×{r.count}</>}
                  </strong>
                  <span>{r.summary}</span>
                  <small>
                    {t(scopeLabels[r.scope])} ·{" "}
                    {new Date(r.lastSeen).toLocaleString(locale)}
                    {hidden.has(r.id) && <EyeOff aria-label={t("已隐藏")} />}
                  </small>
                </summary>
                {r.file && (
                  <code>
                    {r.file}
                    {r.line ? ":" + r.line : ""}
                  </code>
                )}
                {r.details && <pre>{r.details}</pre>}
              </details>
              <Dropdown.Root modal={false}>
                <Dropdown.Trigger aria-label={t("警告操作")}>
                  <MoreHorizontal />
                </Dropdown.Trigger>
                <Dropdown.Content
                  className="settings-project-menu"
                  align="end"
                  sideOffset={4}
                >
                  <Dropdown.Item onSelect={() => void copy(r)}>
                    {t("复制警告")}
                  </Dropdown.Item>
                  <Dropdown.Item onSelect={() => dismiss(r, hidden.has(r.id))}>
                    {t(hidden.has(r.id) ? "恢复警告" : "隐藏警告")}
                  </Dropdown.Item>
                </Dropdown.Content>
              </Dropdown.Root>
            </li>
          ))}
        </ul>
      )}
      {(dismissed > 0 || includeHidden) && (
        <label className="warning-filter">
          <input
            type="checkbox"
            checked={includeHidden}
            onChange={(e) => toggle(e.target.checked)}
          />
          {t("显示已隐藏")} ({dismissed})
        </label>
      )}
    </section>
  );
}
