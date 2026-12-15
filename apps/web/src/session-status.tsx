import { useEffect, useState } from "react";
import { useLocale } from "./i18n";
import { post } from "./api";
import { CopyButton } from "./code";
import { Quota } from "./dialogs";
import { outcome } from "./workspace";
import { Usage } from "./activity";
import { sandboxLabel } from "./modes";

type Settings = {
  model?: string;
  provider?: string;
  effort?: string;
  serviceTier?: string;
  profile?: string;
  sandbox?: string;
  policy?: string;
  reviewer?: string;
};
type Turn = Settings & {
  id?: string;
  state: string;
  kind: string;
  mode?: string;
  requestedModel?: string;
  queued: number;
  networkAccess?: boolean;
  runtimeRoots?: string[];
  additionalWritableRoots?: string[];
  instructionSources?: string[];
  tokens?: {
    last: { totalTokens: number; inputTokens: number; outputTokens: number };
    total: { totalTokens: number; inputTokens: number; outputTokens: number };
    modelContextWindow?: number | null;
  };
};
type View = {
  cwd?: string;
  threadId?: string;
  nativeStatus?: string;
  archived: boolean;
  cliVersion?: string;
  defaults: Settings;
  live?: Turn;
  last?: Turn;
};
type Row = [string, string | undefined];

function Details({ rows }: { rows: Row[] }) {
  return (
    <dl className="session-status-details">
      {rows.map(
        ([key, value]) =>
          value && (
            <div key={key}>
              <dt>{key}</dt>
              <dd>{value}</dd>
            </div>
          ),
      )}
    </dl>
  );
}
const states: Record<string, string> = {
  active: "执行中",
  idle: "空闲",
  notLoaded: "尚未加载",
  systemError: "原生线程异常",
};

export function SessionStatusPanel({
  cwd,
  threadId,
  connected,
  activeTurnId,
  revision,
  settings,
}: {
  cwd?: string;
  threadId?: string;
  connected: boolean;
  activeTurnId?: string;
  revision: number;
  settings: () => void;
}) {
  const { t: tr, locale } = useLocale();
  const [value, set] = useState<View>();
  const [error, fail] = useState("");
  const [tab, choose] = useState<"overview" | "configuration" | "session">(
    "overview",
  );
  const [refresh, reload] = useState(0);
  useEffect(() => {
    if (!connected) return;
    const controller = new AbortController();
    const { signal } = controller;
    let reading = false;
    function read() {
      if (reading || document.hidden) return;
      reading = true;
      post("session-status", { cwd, threadId }, signal)
        .then((view) => {
          if (!signal.aborted) {
            set(view);
            fail("");
          }
        })
        .catch((e: Error) => {
          if (!signal.aborted) fail(e.message);
        })
        .finally(() => {
          reading = false;
        });
    }
    read();
    const timer = setInterval(read, 3500);
    return () => {
      controller.abort();
      clearInterval(timer);
    };
  }, [cwd, threadId, connected, activeTurnId, revision, refresh]);

  const actual = value?.live ?? value?.last;
  const label = value?.live ? tr("当前轮次已观测配置") : tr("上一轮已观测配置");
  const tier = (s?: string) =>
    s === "priority" ? tr("快速") : s === "default" ? tr("标准") : undefined;
  function settingsRows(s: Settings, actual?: boolean): Row[] {
    return [
      [tr("模型"), s.model],
      [tr("提供商"), s.provider],
      [tr("推理强度"), s.effort],
      [tr("服务档位"), tier(s.serviceTier)],
      [tr("权限配置"), s.profile],
      [
        tr("沙箱"),
        s.sandbox && (actual ? tr(sandboxLabel(s.sandbox)) : s.sandbox),
      ],
      [tr("审批策略"), s.policy],
      [tr("审批者"), s.reviewer],
    ];
  }
  const name = value?.nativeStatus ? states[value.nativeStatus] : undefined;
  const session: Row[] = [
    [tr("目录"), value?.cwd],
    [tr("会话 ID"), value?.threadId],
    [tr("CLI 版本"), value?.cliVersion],
    [
      tr("会话状态"),
      value?.archived ? tr("已归档") : name ? tr(name) : undefined,
    ],
    [tr("轮次 ID"), actual?.id],
    [
      tr("本轮结果"),
      actual
        ? actual.state === "inProgress"
          ? tr("执行中")
          : tr(outcome(actual.state))
        : undefined,
    ],
    [
      tr("协作模式"),
      actual?.mode === "plan"
        ? "Plan"
        : actual?.mode === "default"
          ? tr("默认")
          : undefined,
    ],
    [tr("排队消息数"), value?.live ? String(value.live.queued) : undefined],
  ];
  const detail: Row[] = actual
    ? [
        ...settingsRows(actual, true),
        [tr("请求的模型"), actual.requestedModel],
        [tr("运行工作区根目录"), actual.runtimeRoots?.join("\n")],
        [
          tr("沙箱报告的附加可写目录"),
          actual.additionalWritableRoots?.join("\n"),
        ],
        [
          tr("沙箱报告的网络访问"),
          actual.networkAccess === undefined
            ? undefined
            : actual.networkAccess
              ? tr("已启用")
              : tr("已停用"),
        ],
        [tr("指令文件"), actual.instructionSources?.join("\n")],
      ]
    : [];
  const totals: Row[] = actual?.tokens
    ? [
        [
          tr("累计令牌"),
          actual.tokens.total.totalTokens.toLocaleString(locale),
        ],
        [
          tr("累计输入"),
          actual.tokens.total.inputTokens.toLocaleString(locale),
        ],
        [
          tr("累计输出"),
          actual.tokens.total.outputTokens.toLocaleString(locale),
        ],
      ]
    : [];
  const defaults = value ? settingsRows(value.defaults) : [];
  const defaultsLabel = value?.cwd
    ? tr("CLI 项目默认配置")
    : tr("CLI 全局默认配置");
  const copyRows = (rows: Row[]) =>
    rows
      .filter(([, v]) => !!v)
      .map(([k, v]) => k + ": " + v)
      .join("\n");
  const copy = [
    copyRows([...session, ...totals]),
    actual ? label + "\n" + copyRows(detail) : "",
    defaults.some(([, value]) => value)
      ? defaultsLabel + "\n" + copyRows(defaults)
      : "",
  ]
    .filter(Boolean)
    .join("\n\n");

  return (
    <section className="defaultsPanel session-status-panel">
      <div className="settingIndex" role="group" aria-label={tr("会话状态")}>
        <button
          aria-pressed={tab === "overview"}
          onClick={() => choose("overview")}
        >
          {tr("概览")}
        </button>
        <button
          aria-pressed={tab === "configuration"}
          onClick={() => choose("configuration")}
        >
          {tr("配置")}
        </button>
        <button
          aria-pressed={tab === "session"}
          onClick={() => choose("session")}
        >
          {tr("会话")}
        </button>
      </div>
      {!connected && <p role="status">{tr("当前未连接 CLI。")}</p>}
      {error && <p role="alert">{tr(error)}</p>}
      {!value && !error && connected && (
        <p role="status">{tr("正在读取会话状态…")}</p>
      )}
      {value && (
        <>
          {tab === "overview" && (
            <>
              <strong>
                {actual ? label : tr("本次服务尚未观测到该会话的轮次。")}
              </strong>
              {actual ? (
                <Details rows={settingsRows(actual, true).slice(0, 4)} />
              ) : (
                <>
                  <small>{defaultsLabel}</small>
                  <Details rows={defaults.slice(0, 4)} />
                </>
              )}
              <Details rows={totals} />
              {actual?.tokens ? (
                <Usage usage={actual.tokens} />
              ) : (
                <small>{tr("CLI 尚未报告此轮次的令牌用量。")}</small>
              )}
              <strong>{tr("使用额度")}</strong>
              <Quota />
            </>
          )}
          {tab === "configuration" && (
            <>
              <strong>{label}</strong>
              {actual ? (
                <Details rows={detail} />
              ) : (
                <small>{tr("本次服务尚未观测到该会话的轮次。")}</small>
              )}
              <strong>{defaultsLabel}</strong>
              <Details rows={defaults} />
              <small>
                {tr(
                  "项目默认值不是历史轮次的实际配置。命名权限配置可细化沙箱摘要。",
                )}
              </small>
            </>
          )}
          {tab === "session" && <Details rows={session} />}
        </>
      )}
      <footer className="session-status-actions">
        <button disabled={!connected} onClick={() => reload((n) => n + 1)}>
          {tr("重新读取")}
        </button>
        {value && <CopyButton text={copy} />}
        <button onClick={settings}>{tr("打开设置")}</button>
      </footer>
    </section>
  );
}
