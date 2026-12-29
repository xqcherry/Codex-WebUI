import { IssueView } from "./issue-view";
import { useLocale } from "./i18n";
import { useState } from "react";
import { Plus } from "lucide-react";
import { post } from "./api";
import { normalizeIssue, type AppIssue } from "./issue";
import { ConfigReview, useSetting } from "./config-recovery";

type Item = {
  name: string;
  enabled: boolean;
  origin: string;
  process?: boolean;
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
  process?: boolean;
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
  const serverOrigin = (server: Item | Preview) =>
    server.process ? tr("本地进程") : server.origin;
  const {
    data: state,
    draft,
    edit,
    review,
    failed,
    saved,
    refresh,
    report,
  } = useSetting<
    { items: Item[]; path: string; version: string; disabled: boolean },
    { name: string; url: string }
  >(JSON.stringify(["mcp", cwd]), (signal, observe) =>
    post("mcp", { op: "read", cwd }, signal, observe),
  );
  const { name = "", url = "" } = draft ?? {};
  const [plan, preview] = useState<Preview>(),
    [busy, wait] = useState(false),
    [message, notify] = useState("");
  const [adding, showForm] = useState(!!draft);
  const [checks, update] = useState(
    new Map<string, { names?: string[]; issue?: AppIssue }>(),
  );
  async function send(request: Request | { op: "check"; name: string }) {
    if (!state || busy || review.blocked) return;
    wait(true);
    report();
    notify("");
    try {
      const result = await post("mcp", {
        ...request,
        cwd,
        version: state.version,
        expected: plan?.expected,
      });
      if (request.op === "check") {
        update((old) =>
          new Map(old).set(request.name, { names: result.names }),
        );
        notify(
          request.name + tr(" · CLI 已发现 ") + result.tools + tr(" 个工具"),
        );
        return;
      }
      if (!plan) {
        preview({ ...result, request });
        return;
      }
      notify(request.name + tr(" · 已核对配置，新会话生效"));
      if (request.op === "add") {
        showForm(false);
      }
      preview(undefined);
      update(new Map());
      if (request.op === "toggle" && draft) refresh();
      else saved();
    } catch (e) {
      const issue = normalizeIssue(e);
      if (request.op === "check" && issue?.recovery !== "resolve") {
        update((old) => new Map(old).set(request.name, { issue }));
      } else {
        failed(
          e,
          request.op === "toggle" && plan && !draft
            ? (data) =>
                data.items.some(
                  (item) =>
                    item.name === request.name &&
                    item.enabled === request.enabled,
                )
            : undefined,
        );
      }
      preview(undefined);
    } finally {
      wait(false);
    }
  }
  return (
    <>
      <ConfigReview state={review} />
      {message && <p role="status">{tr(message)}</p>}
      {state ? (
        <>
          {plan ? (
            <>
              <strong>
                {plan.name} · {serverOrigin(plan)}
              </strong>
              <p>
                {plan.request.op === "add"
                  ? tr("将新增 HTTP 服务，默认停用")
                  : plan.enabled
                    ? tr("新会话将允许 CLI 连接该服务并发现工具")
                    : tr("后续新会话将停用此服务")}{" "}
                {tr("将自动备份")}
              </p>
              <button
                disabled={busy || review.blocked}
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
                <p role="alert">{tr("CLI 未启用此项目的配置")}</p>
              )}
              {state.items.map((s) => (
                <article className="service-row" key={s.name}>
                  <details>
                    <summary>
                      <strong>
                        {s.name} · {s.enabled ? tr("已配置") : tr("已停用")}
                      </strong>
                      {checks.get(s.name)?.names && (
                        <small>
                          {tr("已连接 ·")} {checks.get(s.name)?.names?.length}{" "}
                          {tr("个工具")}
                        </small>
                      )}
                    </summary>
                    <div>
                      {serverOrigin(s)}
                      {!s.local && tr(" · 继承")}
                    </div>
                    {checks.get(s.name)?.names?.map((tool) => (
                      <div key={tool}>{tool}</div>
                    ))}
                  </details>
                  <IssueView issue={checks.get(s.name)?.issue} />
                  {s.mutable && (
                    <button
                      className="service-toggle"
                      aria-pressed={s.enabled}
                      disabled={busy || review.blocked}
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
                      disabled={busy || review.blocked}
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
                      onChange={(e) => edit({ name: e.target.value, url })}
                      disabled={busy}
                      maxLength={80}
                    />
                    <input
                      aria-label={tr("服务地址")}
                      placeholder="https://…/mcp"
                      autoComplete="off"
                      value={url}
                      onChange={(e) => edit({ name, url: e.target.value })}
                      disabled={busy}
                      maxLength={2048}
                    />
                    <small>
                      {tr("请勿填写令牌或账号密码。支持 HTTPS 和本机 HTTP")}
                    </small>
                    <button
                      disabled={busy || review.blocked || !url || !name}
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
        !review.issue && <p>{tr("正在读取配置…")}</p>
      )}
      {!plan && (
        <div className="service-actions">
          <button onClick={back} disabled={busy}>
            {tr("返回设置")}
          </button>
          {state?.path && <code className="config-path">{state.path}</code>}
        </div>
      )}
    </>
  );
}
