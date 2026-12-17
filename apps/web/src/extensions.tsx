import { ToolSearch } from "./tool-panel";
import { useLocale } from "./i18n";
import { lazy, Suspense, useState, useEffect } from "react";
import { post } from "./api";
const ServiceActions = lazy(() => import("./service-actions"));

type Entry = {
  kind: "hook" | "plugin";
  label: string;
  detail: string;
  source: string;
  managed: boolean;
  id: string;
  enabled: boolean;
  trust?: string;
  trustMutable?: boolean;
};
type Action = "toggle" | "trust" | "revoke";
type Plan = {
  item: Entry;
  key: string;
  expected: string;
  path: string;
  action: Action;
  execution?: string;
  sourcePath?: string;
};
const trust: Record<string, string> = {
  trusted: "已信任",
  untrusted: "未信任",
  modified: "内容已变更",
  managed: "受管理",
};
function HookExecution({ id, cwd }: { id: string; cwd?: string }) {
  const [content, set] = useState("加载中…");
  useEffect(() => {
    const c = new AbortController();
    post("extensions", { op: "detail", id, cwd }, c.signal).then(
      (r) => set(r.execution || "暂无执行详情"),
      (e) => {
        if (!c.signal.aborted) set(e.message);
      },
    );
    return () => c.abort();
  }, [id, cwd]);
  return <pre>{content}</pre>;
}
export function Extensions({ cwd, back }: { cwd?: string; back: () => void }) {
  const { t: tr } = useLocale();
  const [project, chooseProject] = useState(true);
  const activeCwd = project ? cwd : undefined;
  const [query, search] = useState("");
  const [expanded, expand] = useState("");
  const [data, set] = useState<{ entries: Entry[]; errors: string[] }>(),
    [error, warn] = useState(""),
    [message, notify] = useState(""),
    [revision, refresh] = useState(0),
    [plan, preview] = useState<Plan>(),
    [busy, wait] = useState(false);
  useEffect(() => {
    const c = new AbortController();
    post("extensions", { cwd: activeCwd, op: "read" }, c.signal)
      .then((r) => {
        if (!c.signal.aborted) set(r);
      })
      .catch((e) => {
        if (!c.signal.aborted) warn(e.message);
      });
    return () => c.abort();
  }, [activeCwd, revision]);
  function reload() {
    expand("");
    set(undefined);
    warn("");
    refresh((n) => n + 1);
  }
  async function submit(item: Entry, action: Action = "toggle") {
    if (busy) return;
    wait(true);
    warn("");
    notify("");
    try {
      const result = await post("extensions", {
        cwd: activeCwd,
        id: item.id,
        ...(action === "toggle"
          ? { op: "toggle", enabled: !item.enabled }
          : { op: "trust", trusted: action === "trust" }),
        expected: plan?.expected,
      });
      if (!plan) {
        preview({ ...result, item, action });
        return;
      }
      preview(undefined);
      notify(item.label + tr(" · 已回读确认，请在新会话中使用"));
      reload();
    } catch (e) {
      warn((e as Error).message);
      preview(undefined);
    } finally {
      wait(false);
    }
  }
  return (
    <section className="defaultsPanel extensions-panel">
      {cwd && !plan && (
        <div className="settingIndex">
          <button
            aria-pressed={!project}
            disabled={busy}
            onClick={() => {
              if (project) {
                chooseProject(false);
                notify("");
                reload();
              }
            }}
          >
            {tr("全局")}
          </button>
          <button
            aria-pressed={project}
            disabled={busy}
            onClick={() => {
              if (!project) {
                chooseProject(true);
                notify("");
                reload();
              }
            }}
          >
            {tr("当前项目")}
          </button>
        </div>
      )}
      {error && <p role="alert">{tr(error)}</p>}
      {message && <p role="status">{tr(message)}</p>}
      {plan ? (
        <>
          <strong>
            {plan.item.label} · {plan.item.detail}
          </strong>
          <code>{plan.sourcePath ?? plan.key}</code>
          {plan.execution && <pre>{plan.execution}</pre>}
          {plan.action !== "toggle" && plan.item.source === "user" && (
            <p>{tr("这是用户级 Hook，信任更改适用于使用此配置的所有项目")}</p>
          )}
          <p>
            {tr("更新用户配置")} {plan.path}
            {tr(
              plan.action === "toggle"
                ? "。启停操作不改变信任状态，也不会执行 Hook"
                : plan.action === "trust"
                  ? "。信任当前 Hook 定义后，CLI 可在匹配事件执行这条命令；命令引用的本地脚本也可能自行变化"
                  : "。撤销此 Hook 的信任记录，不更改启停状态",
            )}
          </p>
          <button
            className="solid"
            disabled={busy}
            onClick={() => submit(plan.item, plan.action)}
          >
            {plan.action === "toggle"
              ? tr("确认") + (plan.item.enabled ? tr("停用") : tr("启用"))
              : tr(plan.action === "trust" ? "确认信任" : "确认撤销信任")}
          </button>
          <button disabled={busy} onClick={() => preview(undefined)}>
            {tr("返回列表")}
          </button>
        </>
      ) : (
        <>
          <ToolSearch
            aria-label={tr("搜索事件、扩展或来源")}
            placeholder={tr("搜索事件、扩展或来源")}
            value={query}
            change={search}
          />
          {data?.errors.map((e) => (
            <small key={e}>{e}</small>
          ))}
          {data
            ? (["hook", "plugin"] as const).map((kind) => {
                const items = data.entries
                  .filter(
                    (i) =>
                      i.kind === kind &&
                      [i.label, i.source, i.detail].some((v) =>
                        v.toLowerCase().includes(query.trim().toLowerCase()),
                      ),
                  )
                  .sort((a, b) => a.label.localeCompare(b.label));
                const groups = new Map<string, Entry[]>();
                for (const item of items) {
                  const rows = groups.get(item.label) ?? [];
                  rows.push(item);
                  groups.set(item.label, rows);
                }
                return (
                  <section key={kind}>
                    <strong>
                      {kind === "hook" ? "Hooks" : tr("已安装扩展")} ·{" "}
                      {items.length}
                    </strong>
                    {!items.length && <small>{tr("暂无内容")}</small>}
                    {[...groups].map(([event, rows]) => (
                      <section key={event}>
                        {rows.length > 1 && (
                          <h4>
                            {event} · {rows.length}
                          </h4>
                        )}
                        {rows.map((item) => (
                          <article className="service-row" key={item.id}>
                            <details
                              open={expanded === item.id}
                              onToggle={(e) => {
                                if (e.currentTarget.open) expand(item.id);
                                else
                                  expand((old) => (old === item.id ? "" : old));
                              }}
                            >
                              <summary>
                                <strong>{item.label}</strong>
                                <small>
                                  {item.enabled ? tr("已启用") : tr("已停用")}{" "}
                                  {item.trust &&
                                    tr(trust[item.trust] || "未知信任状态")}
                                </small>
                              </summary>
                              <div>
                                {item.detail} ·{" "}
                                {item.kind === "hook" && item.source === "user"
                                  ? tr("用户 Hook")
                                  : item.source}
                              </div>
                              {kind === "hook" && expanded === item.id && (
                                <HookExecution id={item.id} cwd={activeCwd} />
                              )}
                            </details>
                            {item.managed ? (
                              <small>{tr("由来源管理")}</small>
                            ) : (
                              <button
                                className="service-toggle"
                                aria-pressed={item.enabled}
                                disabled={busy}
                                onClick={() => submit(item)}
                              >
                                {item.enabled ? tr("停用") : tr("启用")}
                              </button>
                            )}
                            {item.trustMutable && item.trust !== "trusted" && (
                              <button
                                disabled={busy}
                                onClick={() => submit(item, "trust")}
                              >
                                {tr("核对并信任")}
                              </button>
                            )}
                            {item.trustMutable &&
                              ["trusted", "modified"].includes(
                                item.trust ?? "",
                              ) && (
                                <button
                                  disabled={busy}
                                  onClick={() => submit(item, "revoke")}
                                >
                                  {tr("撤销信任")}
                                </button>
                              )}
                          </article>
                        ))}
                      </section>
                    ))}
                  </section>
                );
              })
            : !error && <small>{tr("正在读取本机扩展…")}</small>}
          <Suspense fallback={<button onClick={back}>{tr("返回设置")}</button>}>
            <ServiceActions
              back={back}
              busy={busy}
              label={tr("刷新扩展")}
              refresh={() => {
                notify("");
                reload();
              }}
            />
          </Suspense>
        </>
      )}
    </section>
  );
}
