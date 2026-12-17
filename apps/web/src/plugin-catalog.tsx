import { ToolSearch, ToolEmpty } from "./tool-panel";
import { useEffect, useState } from "react";
import { post } from "./api";
import { useLocale } from "./i18n";

type Entry = {
  id: string;
  identity: string;
  name: string;
  marketplace: string;
  version: string;
  excerpt: string;
  installed: boolean;
  enabled: boolean;
  action: "install" | "uninstall" | null;
};
type Catalog = { rows: Entry[]; partial: boolean };
type Detail = Entry & {
  expected: string;
  description: string;
  skills: string[];
  apps: string[];
  services: string[];
  hooks: string[];
  project?: { configured: boolean | null; mutable: boolean };
};
type Receipt =
  { installed: boolean; apps: string[] } | { configured: boolean | null };
const overrides = [
  [true, "为项目启用"],
  [false, "为项目停用"],
  [null, "清除项目覆盖"],
] as const;

export function PluginCatalog({
  cwd,
  back,
  extensions,
  sources,
}: {
  cwd?: string;
  back: () => void;
  extensions: () => void;
  sources?: () => void;
}) {
  const { t } = useLocale();
  const [project, setProject] = useState(false);
  const scope = project ? cwd : undefined;
  const [configured, configure] = useState<boolean | null>();
  const [catalog, show] = useState<Catalog>();
  const [item, select] = useState("");
  const [details, open] = useState<Detail>();
  const [query, search] = useState("");
  const [installed, onlyInstalled] = useState(false);
  const [confirm, prepare] = useState(false);
  const [busy, wait] = useState(false);
  const [error, fail] = useState("");
  const [receipt, remember] = useState<Receipt>();
  const [revision, refresh] = useState(0);
  const [limit, more] = useState(30);

  useEffect(() => {
    const controller = new AbortController();
    post("plugin-catalog", { op: "list", cwd: scope }, controller.signal).then(
      (result: Catalog) => {
        if (!controller.signal.aborted) show(result);
      },
      (e: Error) => {
        if (!controller.signal.aborted) fail(e.message);
      },
    );
    return () => controller.abort();
  }, [revision, scope]);

  useEffect(() => {
    if (!item) return;
    const controller = new AbortController();
    post(
      "plugin-catalog",
      { op: "inspect", id: item, cwd: scope },
      controller.signal,
    ).then(
      (result: Detail) => {
        if (!controller.signal.aborted) open(result);
      },
      (e: Error) => {
        if (!controller.signal.aborted) fail(e.message);
      },
    );
    return () => controller.abort();
  }, [item, scope]);

  function reset() {
    select("");
    open(undefined);
    prepare(false);
    configure(undefined);
    fail("");
  }

  async function commit() {
    if (busy || !details) return;
    const payload = scope
      ? details.project?.mutable && configured !== undefined
        ? { op: "configure", cwd: scope, enabled: configured }
        : null
      : confirm && details.action
        ? { op: "change", action: details.action }
        : null;
    if (!payload) return;
    wait(true);
    fail("");
    remember(undefined);
    try {
      const result = await post("plugin-catalog", {
        ...payload,
        id: details.id,
        expected: details.expected,
      });
      remember(result);
      reset();
      refresh((n) => n + 1);
    } catch (e) {
      reset();
      fail((e as Error).message);
      refresh((n) => n + 1);
    } finally {
      wait(false);
    }
  }

  const found = catalog?.rows.filter((row) => {
    if (installed && !(scope ? row.enabled : row.installed)) return false;
    return [row.name, row.marketplace, row.identity, row.excerpt].some((text) =>
      text.toLowerCase().includes(query.trim().toLowerCase()),
    );
  });
  const action = details?.action;
  return (
    <section className="defaultsPanel plugin-catalog">
      <button disabled={busy} onClick={back}>
        {t("返回设置")}
      </button>
      {cwd && !item && (
        <div
          className="settingIndex"
          role="group"
          aria-label={t("插件市场范围")}
        >
          {([false, true] as const).map((projectMode) => (
            <button
              key={String(projectMode)}
              aria-pressed={project === projectMode}
              disabled={busy}
              onClick={() => {
                if (project === projectMode) return;
                reset();
                remember(undefined);
                show(undefined);
                search("");
                more(30);
                onlyInstalled(false);
                setProject(projectMode);
              }}
            >
              {t(projectMode ? "当前项目市场" : "用户插件市场")}
            </button>
          ))}
        </div>
      )}
      <p>
        {t(
          scope
            ? "当前项目市场仅修改此项目的插件配置，不会安装用户级插件"
            : "浏览 CLI 已配置的用户级本机插件市场。安装与卸载会影响此用户的所有项目",
        )}
      </p>
      {catalog?.partial && <p role="status">{t("部分本机插件市场加载失败")}</p>}
      {error && (
        <p role="alert" className="error">
          {t(error)}
        </p>
      )}
      {receipt && "configured" in receipt && (
        <p role="status">{t("CLI 已核对项目插件状态")}</p>
      )}
      {receipt && "apps" in receipt && (
        <p role="status">
          {t(
            receipt.installed
              ? "CLI 已确认插件安装并启用"
              : "CLI 已确认插件卸载",
          )}
          {receipt.apps.length > 0 && (
            <>
              {" "}
              · {t("需要连接的应用")}：{receipt.apps.join("、")}
            </>
          )}
        </p>
      )}
      {item ? (
        <>
          <button disabled={busy} onClick={reset}>
            {t("返回列表")}
          </button>
          {details ? (
            <article className="defaultsPanel">
              <h3>{details.name}</h3>
              <p>
                {details.marketplace} · {details.identity}
              </p>
              {details.version && (
                <p>
                  {t("本机版本")}：{details.version}
                </p>
              )}
              {details.description && <p>{details.description}</p>}
              <dl className="session-status-details">
                {(
                  [
                    ["技能", details.skills],
                    ["应用", details.apps],
                    ["MCP 服务", details.services],
                    ["Hook 事件", details.hooks],
                  ] as const
                ).map(([label, values]) => (
                  <div key={label}>
                    <dt>{t(label)}</dt>
                    <dd>{values.join("、") || t("无")}</dd>
                  </div>
                ))}
              </dl>
              <p>
                {t(
                  details.project || details.installed
                    ? details.enabled
                      ? "已启用"
                      : "已停用"
                    : "未安装",
                )}
              </p>
              {details.project ? (
                <>
                  <small>
                    {t("当前项目的显式设置")}：
                    {t(
                      details.project.configured === null
                        ? "无项目覆盖"
                        : details.project.configured
                          ? "已启用"
                          : "已停用",
                    )}
                  </small>
                  {details.project.mutable ? (
                    configured === undefined ? (
                      <div className="settingIndex">
                        {overrides.map(([value, name]) => (
                          <button
                            key={String(value)}
                            disabled={details.project?.configured === value}
                            onClick={() => configure(value)}
                          >
                            {t(name)}
                          </button>
                        ))}
                      </div>
                    ) : (
                      <>
                        <p>
                          {t(
                            overrides.find(
                              ([value]) => value === configured,
                            )![1],
                          )}{" "}
                          · {t("仅修改当前项目配置；CLI 可能更新本机插件缓存")}
                        </p>
                        <button
                          className="solid"
                          disabled={busy}
                          onClick={() => void commit()}
                        >
                          {t("确认项目插件变更")}
                        </button>
                        <button
                          disabled={busy}
                          onClick={() => configure(undefined)}
                        >
                          {t("取消")}
                        </button>
                      </>
                    )
                  ) : (
                    <p>{t("此插件的安装状态由来源或策略管理")}</p>
                  )}
                </>
              ) : action ? (
                confirm ? (
                  <>
                    <p>
                      {t(
                        action === "install"
                          ? "确认后由 CLI 安装并启用；新对话可能加载该插件的技能、服务及 Hook"
                          : "确认后由 CLI 卸载用户级插件，不会删除市场来源",
                      )}
                    </p>
                    <button
                      className="solid"
                      disabled={busy}
                      onClick={() => void commit()}
                    >
                      {t(
                        action === "install" ? "确认安装插件" : "确认卸载插件",
                      )}
                    </button>
                    <button disabled={busy} onClick={() => prepare(false)}>
                      {t("取消")}
                    </button>
                  </>
                ) : (
                  <button onClick={() => prepare(true)}>
                    {t(action === "install" ? "预览插件安装" : "预览插件卸载")}
                  </button>
                )
              ) : (
                <p>{t("此插件的安装状态由来源或策略管理")}</p>
              )}
            </article>
          ) : (
            !error && <p role="status">{t("正在读取插件详情…")}</p>
          )}
        </>
      ) : (
        <>
          <div className="session-status-actions">
            {" "}
            <button onClick={extensions}>{t("查看 Hooks 与已安装扩展")}</button>
            {!scope && sources && (
              <button onClick={sources}>{t("管理市场来源")}</button>
            )}
          </div>
          <ToolSearch
            aria-label={t("搜索插件")}
            placeholder={t("搜索插件")}
            value={query}
            maxLength={200}
            change={(v) => {
              search(v);
              more(30);
            }}
          />
          <div className="session-status-actions">
            <label>
              <input
                type="checkbox"
                checked={installed}
                onChange={(event) => {
                  onlyInstalled(event.currentTarget.checked);
                  more(30);
                }}
              />
              {t(scope ? "仅显示项目已启用插件" : "仅显示已安装插件")}
            </label>
            <button
              onClick={() => {
                fail("");
                refresh((n) => n + 1);
              }}
            >
              {t("刷新插件市场")}
            </button>
            {found && <small>{found.length}</small>}
          </div>
          {found ? (
            found.length ? (
              <ul className="catalog-results">
                {found.slice(0, limit).map((row) => (
                  <li key={row.id}>
                    <button
                      aria-label={t("查看插件") + " " + row.identity}
                      onClick={() => {
                        fail("");
                        remember(undefined);
                        select(row.id);
                      }}
                    >
                      {row.name} · {row.marketplace}
                    </button>
                    <span data-active={scope ? row.enabled : row.installed}>
                      {t(
                        scope
                          ? row.enabled
                            ? "已启用"
                            : "已停用"
                          : row.installed
                            ? "已安装"
                            : "未安装",
                      )}
                    </span>
                    {row.excerpt && <div>{row.excerpt}</div>}
                  </li>
                ))}
              </ul>
            ) : (
              <ToolEmpty title={t("没有匹配的本机插件")} />
            )
          ) : (
            !error && <p role="status">{t("正在读取插件市场…")}</p>
          )}
          {found && found.length > limit && (
            <button onClick={() => more((n) => n + 30)}>{t("加载更多")}</button>
          )}
        </>
      )}
    </section>
  );
}
