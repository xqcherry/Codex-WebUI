import { useEffect, useState } from "react";
import { useLocale } from "./i18n";
import { post } from "./api";
import { CopyButton } from "./code";
import { useQuota, QuotaView } from "./dialogs";
import { RefreshCw, Settings as SettingsIcon, X } from "lucide-react";
import { outcome } from "./workspace";
import { sandboxLabel } from "./turn-options";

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
type Row = [string, string | undefined, string?];

function Details({ rows, title }: { rows: Row[]; title?: string }) {
  if (!rows.some(([, value]) => value)) return null;
  return (
    <section>
      {title && <h3>{title}</h3>}
      <dl className="session-status-details">
        {rows.map(
          ([key, value, copyLabel]) =>
            value && (
              <div key={key}>
                <dt>{key}</dt>
                <dd>{copyLabel ? <code>{value}</code> : value}</dd>
                {copyLabel && <CopyButton label={copyLabel} text={value} />}
              </div>
            ),
        )}
      </dl>
    </section>
  );
}

function ContextUsage({ tokens }: { tokens: NonNullable<Turn["tokens"]> }) {
  const { t: tr, locale } = useLocale();
  const { last, modelContextWindow: limit } = tokens;
  const used = last.totalTokens;
  const percent =
    limit && limit > 0
      ? used > 0 && used < limit / 100
        ? "<1%"
        : Math.round((used * 100) / limit) + "%"
      : undefined;
  return (
    <section className="status-context">
      <h3>
        {tr("上下文占用")}
        {percent !== undefined && <span>{percent}</span>}
      </h3>
      {percent !== undefined && (
        <progress aria-label={tr("上下文占用")} value={used} max={limit!} />
      )}
      <div>
        {used.toLocaleString(locale)}
        {percent !== undefined && " / " + limit!.toLocaleString(locale)} tokens
      </div>
      <small>
        {tr("本次输入")} {last.inputTokens.toLocaleString(locale)} ·{" "}
        {tr("本次输出")} {last.outputTokens.toLocaleString(locale)}
      </small>
    </section>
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
  close,
}: {
  cwd?: string;
  threadId?: string;
  connected: boolean;
  activeTurnId?: string;
  revision: number;
  settings?: () => void;
  close: () => void;
}) {
  const { t: tr, locale } = useLocale();
  const [value, set] = useState<View>();
  const [error, fail] = useState("");
  const [tab, choose] = useState<"overview" | "configuration" | "session">(
    "overview",
  );
  const [refresh, reload] = useState(0);
  const [settled, complete] = useState(0);
  const quota = useQuota(connected, refresh);
  const refreshing =
    connected && refresh > 0 && (settled !== refresh || quota.loading);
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
          if (!signal.aborted) complete(refresh);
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
  function modelRows(s: Settings): Row[] {
    return [
      [tr("模型"), s.model],
      [tr("提供商"), s.provider],
      [tr("推理强度"), s.effort],
      [tr("服务档位"), tier(s.serviceTier)],
    ];
  }
  function permissionRows(s: Settings, observed = false): Row[] {
    return [
      [tr("权限配置"), s.profile],
      [
        tr("沙箱"),
        s.sandbox && (observed ? tr(sandboxLabel(s.sandbox)) : s.sandbox),
      ],
      [tr("审批策略"), s.policy],
      [tr("审批者"), s.reviewer],
    ];
  }
  const result =
    actual &&
    (actual.state === "inProgress" ? tr("执行中") : tr(outcome(actual.state)));
  const name = value?.nativeStatus ? states[value.nativeStatus] : undefined;
  const session: Row[] = [
    [tr("目录"), value?.cwd, "复制目录"],
    [tr("会话 ID"), value?.threadId, "复制会话 ID"],
    [tr("CLI 版本"), value?.cliVersion],
    [
      tr("会话状态"),
      value?.archived ? tr("已归档") : name ? tr(name) : undefined,
    ],
  ];
  const turn: Row[] = [
    [tr("轮次 ID"), actual?.id, "复制轮次 ID"],
    [tr("本轮结果"), result],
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
  const model: Row[] = actual
    ? [...modelRows(actual), [tr("请求的模型"), actual.requestedModel]]
    : [];
  const permissions: Row[] = actual
    ? [
        ...permissionRows(actual, true),
        [
          tr("沙箱报告的网络访问"),
          actual.networkAccess === undefined
            ? undefined
            : tr(actual.networkAccess ? "已启用" : "已停用"),
        ],
      ]
    : [];
  const workspace: Row[] = actual
    ? [
        [tr("运行工作区根目录"), actual.runtimeRoots?.join("\n")],
        [
          tr("沙箱报告的附加可写目录"),
          actual.additionalWritableRoots?.join("\n"),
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
  const defaults = value
    ? [...modelRows(value.defaults), ...permissionRows(value.defaults)]
    : [];
  const defaultsLabel = value?.cwd
    ? tr("CLI 项目默认配置")
    : tr("CLI 全局默认配置");
  const copyRows = (rows: Row[]) =>
    rows
      .filter(([, v]) => !!v)
      .map(([k, v]) => k + ": " + v)
      .join("\n");
  const copy = [
    copyRows([...session, ...turn, ...totals]),
    actual
      ? label + "\n" + copyRows([...model, ...permissions, ...workspace])
      : "",
    defaults.some(([, value]) => value)
      ? defaultsLabel + "\n" + copyRows(defaults)
      : "",
  ]
    .filter(Boolean)
    .join("\n\n");

  const summary = actual ?? value?.defaults;
  const tabs = {
    overview: tr("概览"),
    configuration: tr("配置"),
    session: tr("会话"),
  };
  const noTurn = tr("本次服务尚未观测到该会话的轮次");
  const defaultInfo = (
    <>
      <Details rows={defaults} />
      <small>
        {tr("项目默认值不是历史轮次的实际配置。命名权限配置可细化沙箱摘要")}
      </small>
    </>
  );
  return (
    <section className="session-status-panel">
      <div className="status-toolbar">
        <b data-dialog-title tabIndex={-1}>
          {tr("会话状态")}
        </b>
        {value && <CopyButton text={copy} label="复制会话状态" />}
        <button
          title={tr("重新读取")}
          aria-label={tr("重新读取")}
          disabled={!connected || refreshing || quota.loading}
          aria-busy={refreshing}
          onClick={() => reload((n) => n + 1)}
        >
          <RefreshCw />
        </button>
        {settings && (
          <button
            title={tr("打开设置")}
            aria-label={tr("打开设置")}
            onClick={settings}
          >
            <SettingsIcon />
          </button>
        )}
        <button title={tr("关闭")} aria-label={tr("关闭")} onClick={close}>
          <X />
        </button>
      </div>
      <div className="status-tabs" role="group" aria-label={tr("会话状态")}>
        {(Object.keys(tabs) as (keyof typeof tabs)[]).map((key) => (
          <button
            key={key}
            aria-pressed={tab === key}
            onClick={() => choose(key)}
          >
            {tabs[key]}
          </button>
        ))}
      </div>
      <div className="status-body" key={tab} tabIndex={0}>
        {!connected && <p role="status">{tr("当前未连接 CLI")}</p>}
        {error && <p role="alert">{tr(error)}</p>}
        {!value && !error && connected && (
          <p role="status">{tr("正在读取会话状态…")}</p>
        )}
        {value && tab === "overview" && (
          <>
            <section className="status-summary">
              <h3>{actual ? label : defaultsLabel}</h3>
              <div>
                <span>{summary?.model || summary?.provider || "—"}</span>
                {actual && <span data-state={actual.state}>{result}</span>}
              </div>
              <p>
                {[
                  summary?.model && summary.provider,
                  summary?.effort,
                  tier(summary?.serviceTier),
                ]
                  .filter(Boolean)
                  .join(" · ")}
              </p>
              {!actual && <small>{noTurn}</small>}
            </section>
            {actual?.tokens ? (
              <>
                <ContextUsage tokens={actual.tokens} />
                <Details rows={totals} />
              </>
            ) : (
              actual && <small>{tr("CLI 尚未报告此轮次的令牌用量")}</small>
            )}
            {connected && (
              <section>
                <h3>{tr("使用额度")}</h3>
                <QuotaView {...quota} />
              </section>
            )}
          </>
        )}
        {value && tab === "configuration" && (
          <>
            {actual ? (
              <>
                <small>{label}</small>
                <Details title={tr("模型与推理")} rows={model} />
                <Details title={tr("权限与审批")} rows={permissions} />
                <Details title={tr("工作区与指令")} rows={workspace} />
                <details>
                  <summary>{defaultsLabel}</summary>
                  {defaultInfo}
                </details>
              </>
            ) : (
              <>
                <small>{noTurn}</small>
                <section>
                  <h3>{defaultsLabel}</h3>
                  {defaultInfo}
                </section>
              </>
            )}
          </>
        )}
        {value && tab === "session" && (
          <>
            <Details title={tr("会话信息")} rows={session} />
            <Details title={tr("轮次信息")} rows={turn} />
          </>
        )}
      </div>
    </section>
  );
}
