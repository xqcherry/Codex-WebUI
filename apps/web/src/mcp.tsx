import { useLocale } from "./i18n";
import { lazy, Suspense, useEffect, useState } from "react";
import { Plus } from "lucide-react";
import { post } from "./api";
const ServiceActions = lazy(() => import("./service-actions"));

type Item = {
  name: string;
  enabled: boolean;
  origin: string;
  local: boolean;
  mutable: boolean;
  checkable: boolean;
};
type Request =
  | { op: "add"; name: string; url: string }
  | { op: "toggle"; name: string; enabled: boolean };
type Preview = {
  request: Request;
  expected: string;
  name: string;
  origin: string;
  enabled: boolean;
};
export function McpSettings({ cwd, back }: { cwd?: string; back: () => void }) {
  const { t: tr } = useLocale();
  const [project, scope] = useState(false);
  return (
    <section className="defaultsPanel">
      <div className="settingIndex">
        <button aria-pressed={!project} onClick={() => scope(false)}>
          {tr("全局")}
        </button>
        {cwd && (
          <button aria-pressed={project} onClick={() => scope(true)}>
            {tr("当前项目")}
          </button>
        )}
      </div>
      <McpLayer
        back={back}
        key={project ? cwd : "global"}
        cwd={project ? cwd : undefined}
      />
    </section>
  );
}
function McpLayer({ cwd, back }: { cwd?: string; back: () => void }) {
  const { t: tr } = useLocale();
  const serverOrigin = (origin: string) =>
    origin === "本地进程" ? tr("本地进程") : origin;
  const [state, set] = useState<{
      items: Item[];
      path: string;
      version: string;
      disabled: boolean;
    }>(),
    [name, rename] = useState(""),
    [url, address] = useState(""),
    [plan, preview] = useState<Preview>(),
    [busy, wait] = useState(false),
    [revision, refresh] = useState(0),
    [error, warn] = useState(""),
    [message, notify] = useState("");
  useEffect(() => {
    const c = new AbortController();
    post("mcp", { op: "read", cwd }, c.signal)
      .then((x) => {
        if (!c.signal.aborted) set(x);
      })
      .catch((e) => {
        if (!c.signal.aborted) warn(e.message);
      });
    return () => c.abort();
  }, [cwd, revision]);
  function reload() {
    discovered(new Map());
    set(undefined);
    warn("");
    refresh((n) => n + 1);
  }
  const [adding, showForm] = useState(false);
  const [tools, discovered] = useState(new Map<string, string[]>());
  async function send(request: Request | { op: "check"; name: string }) {
    if (!state || busy) return;
    wait(true);
    warn("");
    notify("");
    try {
      const result = await post("mcp", {
        ...request,
        cwd,
        version: state.version,
        expected: plan?.expected,
      });
      if (request.op === "check") {
        discovered((old) => new Map(old).set(request.name, result.names));
        notify(
          request.name + tr(" · CLI 已发现 ") + result.tools + tr(" 个工具"),
        );
        return;
      }
      if (!plan) {
        preview({ ...result, request });
        return;
      }
      notify(request.name + tr(" · 已核对配置，新会话生效。"));
      if (request.op === "add") {
        showForm(false);
        rename("");
        address("");
      }
      preview(undefined);
      reload();
    } catch (e) {
      if (request.op === "check")
        discovered((old) => {
          const next = new Map(old);
          next.delete(request.name);
          return next;
        });
      warn((e as Error).message);
      preview(undefined);
    } finally {
      wait(false);
    }
  }
  return (
    <>
      {error && <p role="alert">{tr(error)}</p>}
      {message && <p role="status">{tr(message)}</p>}
      {state ? (
        <>
          {plan ? (
            <>
              <strong>
                {plan.name} · {serverOrigin(plan.origin)}
              </strong>
              <p>
                {plan.request.op === "add"
                  ? tr("将新增 HTTP 服务，默认停用。")
                  : plan.enabled
                    ? tr("新会话将允许 CLI 连接该服务并发现工具。")
                    : tr("后续新会话将停用此服务。")}{" "}
                {tr("将自动备份。")}
              </p>
              <button
                disabled={busy}
                className="solid"
                onClick={() => send(plan.request)}
              >
                {tr("确认")}{" "}
                {plan.request.op === "add"
                  ? tr("新增")
                  : plan.enabled
                    ? tr("启用")
                    : tr("停用")}
              </button>
              <button disabled={busy} onClick={() => preview(undefined)}>
                {tr("取消")}
              </button>
            </>
          ) : (
            <>
              {state.disabled && (
                <p role="alert">{tr("CLI 未启用此项目的配置。")}</p>
              )}
              {state.items.map((s) => (
                <article className="service-row" key={s.name}>
                  <details>
                    <summary>
                      <strong>
                        {s.name} · {s.enabled ? tr("已配置") : tr("已停用")}
                      </strong>
                      {tools.has(s.name) && (
                        <small>
                          {tr("已连接 ·")} {tools.get(s.name)?.length}{" "}
                          {tr("个工具")}
                        </small>
                      )}
                    </summary>
                    <div>
                      {serverOrigin(s.origin)}
                      {!s.local && tr(" · 继承")}
                    </div>
                    {tools.get(s.name)?.map((tool) => (
                      <div key={tool}>{tool}</div>
                    ))}
                  </details>
                  {s.mutable && (
                    <button
                      className="service-toggle"
                      aria-pressed={s.enabled}
                      disabled={busy}
                      onClick={() =>
                        send({
                          op: "toggle",
                          name: s.name,
                          enabled: !s.enabled,
                        })
                      }
                    >
                      {s.enabled ? tr("停用") : tr("启用")}
                    </button>
                  )}
                  {s.checkable && (
                    <button
                      title={tr("由 CLI 查询工具目录")}
                      disabled={busy}
                      onClick={() => send({ op: "check", name: s.name })}
                    >
                      {tr("检查连接")}
                    </button>
                  )}
                </article>
              ))}
              {!state.items.length && (
                <p className="services-empty">{tr("暂无已配置服务")}</p>
              )}
              {!state.disabled && (
                <details
                  open={adding}
                  onToggle={(e) => showForm(e.currentTarget.open)}
                >
                  <summary className="add-service">
                    <Plus />
                    {tr("新增 HTTP 服务")}
                  </summary>
                  <div className="mcpForm">
                    <input
                      aria-label={tr("服务名称")}
                      placeholder={tr("服务名称")}
                      value={name}
                      onChange={(e) => rename(e.target.value)}
                      maxLength={80}
                    />
                    <input
                      aria-label={tr("服务地址")}
                      placeholder="https://…/mcp"
                      autoComplete="off"
                      value={url}
                      onChange={(e) => address(e.target.value)}
                      maxLength={2048}
                    />
                    <small>
                      {tr("请勿填写令牌或账号密码。支持 HTTPS 和本机 HTTP。")}
                    </small>
                    <button
                      disabled={busy || !url || !name}
                      onClick={() => send({ op: "add", name, url })}
                    >
                      {tr("预览新增")}
                    </button>
                  </div>
                </details>
              )}
            </>
          )}
        </>
      ) : (
        !error && <p>{tr("正在读取配置…")}</p>
      )}
      {!plan && (
        <Suspense fallback={<button onClick={back}>{tr("返回设置")}</button>}>
          <ServiceActions
            path={state?.path}
            back={back}
            busy={busy}
            label={tr("刷新服务")}
            refresh={() => {
              notify("");
              reload();
            }}
          />
        </Suspense>
      )}
    </>
  );
}
