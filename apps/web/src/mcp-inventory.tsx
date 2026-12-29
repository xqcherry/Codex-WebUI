import type { AppIssue } from "./issue";
import { IssueView, useIssue } from "./issue-view";
import { useEffect, useRef, useState } from "react";
import { useLocale } from "./i18n";
import { post } from "./api";

type CatalogEntry = { name: string; description?: string; scheme?: string };
type Service = {
  name: string;
  status: string;
  issue?: AppIssue;
  toolCount: number;
  tools?: CatalogEntry[];
  resources?: CatalogEntry[];
  templates?: CatalogEntry[];
  truncated?: boolean;
};
type Page = { items: Service[]; nextCursor: string | null };
const statusNames: Record<string, string> = {
  connected: "已连接",
  disabled: "已停用",
  notStarted: "未启动",
  starting: "正在启动",
  cancelled: "已取消",
  authenticationRequired: "需要认证",
  failed: "连接失败",
  unknown: "未知",
};

export function McpInventory({
  threadId,
  verbose,
  config,
}: {
  threadId?: string;
  verbose: boolean;
  config: () => void;
}) {
  const { t: tr } = useLocale();
  const [detail, changeDetail] = useState(verbose);
  const [local, useLocal] = useState(!!threadId);
  const [page, show] = useState<Page>();
  const [busy, wait] = useState(false);
  const [error, warn, refresh] = useIssue(
    JSON.stringify([detail, local, threadId]),
  );
  const active = useRef<AbortController>(undefined);
  const request = {
    detail: detail ? "verbose" : "summary",
    threadId: local ? threadId : undefined,
  };
  useEffect(() => {
    const controller = new AbortController();
    active.current = controller;
    wait(true);
    warn("");
    show(undefined);
    post("mcp-inventory", request, controller.signal, warn).then(
      (data) => {
        if (!controller.signal.aborted) {
          show(data);
          wait(false);
        }
      },
      (e: Error) => {
        if (!controller.signal.aborted) {
          warn(e);
          wait(false);
        }
      },
    );
    return () => controller.abort();
  }, [detail, local, threadId, refresh]);

  async function next() {
    const controller = active.current;
    if (busy || !controller || !page?.nextCursor) return;
    wait(true);
    warn("");
    try {
      const result: Page = await post(
        "mcp-inventory",
        { ...request, cursor: page.nextCursor },
        controller.signal,
      );
      if (!controller.signal.aborted)
        show({ ...result, items: [...page.items, ...result.items] });
    } catch (e) {
      if (!controller.signal.aborted) warn(e);
    } finally {
      if (!controller.signal.aborted) wait(false);
    }
  }
  function list(title: string, items: CatalogEntry[] | undefined) {
    return (
      !!items?.length && (
        <div>
          <strong>{tr(title)}</strong>
          <ul>
            {items.map((item, i) => (
              <li key={i}>
                <code>{item.name}</code>
                {item.scheme && <small> · {item.scheme}</small>}
                {item.description && <div>{item.description}</div>}
              </li>
            ))}
          </ul>
        </div>
      )
    );
  }
  return (
    <section className="defaultsPanel">
      <div className="session-status-actions">
        <span>{local ? tr("当前会话") : tr("CLI 全局")}</span>
        {threadId && (
          <button disabled={busy} onClick={() => useLocal((v) => !v)}>
            {local ? tr("查看 CLI 全局服务") : tr("查看当前会话服务")}
          </button>
        )}
        <button
          disabled={busy}
          aria-pressed={detail}
          onClick={() => changeDetail((v) => !v)}
        >
          {tr("工具和资源详情")}
        </button>
        <button onClick={config}>{tr("MCP 服务配置")}</button>
      </div>
      {busy && <p role="status">{tr("正在读取 MCP 服务清单")}</p>}
      <IssueView issue={error} />
      {page && !page.items.length && !page.nextCursor && (
        <p role="status">{tr("没有已发现的 MCP 服务")}</p>
      )}
      {page?.items.map((service, i) => (
        <article key={i} className="mcp-inventory-service">
          <b>{service.name}</b> ·{" "}
          {service.issue ? (
            <IssueView issue={service.issue} />
          ) : (
            tr(statusNames[service.status] ?? "未知")
          )}{" "}
          · {tr("工具数")} {service.toolCount}
          {detail && (
            <>
              {list("工具", service.tools)}
              {list("资源", service.resources)}
              {list("资源模板", service.templates)}
              {service.truncated && (
                <p>{tr("该服务的详情列表仅显示前 500 项")}</p>
              )}
            </>
          )}
        </article>
      ))}
      {page?.nextCursor && (
        <button disabled={busy} onClick={next}>
          {tr("加载更多")}
        </button>
      )}
    </section>
  );
}
