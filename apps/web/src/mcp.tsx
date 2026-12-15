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
  const [project, scope] = useState(false);
  return (
    <section className="defaultsPanel">
      <div className="settingIndex">
        <button aria-pressed={!project} onClick={() => scope(false)}>
          全局
        </button>
        {cwd && (
          <button aria-pressed={project} onClick={() => scope(true)}>
            当前项目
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
        notify(request.name + " · CLI 已发现 " + result.tools + " 个工具");
        return;
      }
      if (!plan) {
        preview({ ...result, request });
        return;
      }
      notify(request.name + " · 已核对配置，新会话生效。");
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
      {error && <p role="alert">{error}</p>}
      {message && <p role="status">{message}</p>}
      {state ? (
        <>
          {plan ? (
            <>
              <strong>
                {plan.name} · {plan.origin}
              </strong>
              <p>
                {plan.request.op === "add"
                  ? "将新增 HTTP 服务，默认停用。"
                  : plan.enabled
                    ? "新会话将允许 CLI 连接该服务并发现工具。"
                    : "后续新会话将停用此服务。"}{" "}
                将自动备份。
              </p>
              <button
                disabled={busy}
                className="solid"
                onClick={() => send(plan.request)}
              >
                确认
                {plan.request.op === "add"
                  ? "新增"
                  : plan.enabled
                    ? "启用"
                    : "停用"}
              </button>
              <button disabled={busy} onClick={() => preview(undefined)}>
                取消
              </button>
            </>
          ) : (
            <>
              {state.disabled && <p role="alert">CLI 未启用此项目的配置。</p>}
              {state.items.map((s) => (
                <article className="service-row" key={s.name}>
                  <details>
                    <summary>
                      <strong>
                        {s.name} · {s.enabled ? "已配置" : "已停用"}
                      </strong>
                      {tools.has(s.name) && (
                        <small>
                          已连接 · {tools.get(s.name)?.length} 个工具
                        </small>
                      )}
                    </summary>
                    <div>
                      {s.origin}
                      {!s.local && " · 继承"}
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
                      {s.enabled ? "停用" : "启用"}
                    </button>
                  )}
                  {s.checkable && (
                    <button
                      title="由 CLI 查询工具目录"
                      disabled={busy}
                      onClick={() => send({ op: "check", name: s.name })}
                    >
                      检查连接
                    </button>
                  )}
                </article>
              ))}
              {!state.items.length && (
                <p className="services-empty">暂无已配置服务</p>
              )}
              {!state.disabled && (
                <details
                  open={adding}
                  onToggle={(e) => showForm(e.currentTarget.open)}
                >
                  <summary className="add-service">
                    <Plus />
                    新增 HTTP 服务
                  </summary>
                  <div className="mcpForm">
                    <input
                      aria-label="服务名称"
                      placeholder="服务名称"
                      value={name}
                      onChange={(e) => rename(e.target.value)}
                      maxLength={80}
                    />
                    <input
                      aria-label="服务地址"
                      placeholder="https://…/mcp"
                      autoComplete="off"
                      value={url}
                      onChange={(e) => address(e.target.value)}
                      maxLength={2048}
                    />
                    <small>
                      请勿填写令牌或账号密码。支持 HTTPS 和本机 HTTP。
                    </small>
                    <button
                      disabled={busy || !url || !name}
                      onClick={() => send({ op: "add", name, url })}
                    >
                      预览新增
                    </button>
                  </div>
                </details>
              )}
            </>
          )}
        </>
      ) : (
        !error && <p>正在读取配置…</p>
      )}
      {!plan && (
        <Suspense fallback={<button onClick={back}>返回设置</button>}>
          <ServiceActions
            path={state?.path}
            back={back}
            busy={busy}
            label="刷新服务"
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
