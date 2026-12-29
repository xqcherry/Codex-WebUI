import { IssueView, useIssue, useResource } from "./issue-view";
import { useLocale } from "./i18n";
import { useState } from "react";
import { post } from "./api";
import { ChoiceMenu } from "./select";
import { skillOrigin, skillScope, skillSearchText } from "./skill-origin";
type Item = {
  id: string;
  name: string;
  description: string;
  scope: string;
  pluginId?: string | null;
  enabled: boolean;
  mutable: boolean;
};
type Request =
  | { op: "install"; source: string }
  | { op: "toggle"; id: string; enabled: boolean };
type Plan = {
  request: Request;
  expected: string;
  name: string;
  path: string;
  markdown?: string;
  files?: { path: string; size: number; executable: boolean }[];
};
export function SkillManager({ cwd, back }: { cwd: string; back: () => void }) {
  const { t: tr } = useLocale();
  const [busy, wait] = useState(false),
    [plan, preview] = useState<Plan>(),
    [source, edit] = useState(""),
    [term, search] = useState(""),
    [origin, chooseOrigin] = useState("all"),
    [error, warn] = useIssue(cwd),
    [message, notify] = useState(""),
    [revision, refresh] = useState(0);
  const { data, issue, pending } = useResource<{
    items: Item[];
    errors: number;
  }>(
    cwd,
    (signal, observe) => post("skills", { op: "list", cwd }, signal, observe),
    revision,
  );
  async function submit(request: Request) {
    if (busy || pending || issue) return;
    wait(true);
    warn("");
    notify("");
    try {
      const result = await post("skills", {
        ...request,
        cwd,
        expected: plan?.expected,
      });
      if (!plan) {
        preview({ ...result, request });
        return;
      }
      notify(
        plan.name +
          " · " +
          (request.op === "install"
            ? result.enabled
              ? tr("已安装并启用")
              : tr("已安装，当前未启用")
            : request.enabled
              ? tr("已启用")
              : tr("已停用")),
      );
      if (request.op === "install") {
        edit("");
        search(plan.name);
        chooseOrigin("user");
      }
      preview(undefined);
      refresh((n) => n + 1);
    } catch (e) {
      warn(e);
      preview(undefined);
      if (plan) refresh((n) => n + 1);
    } finally {
      wait(false);
    }
  }
  const query = term.trim().toLowerCase();
  const skills = data?.items.filter(
    (s) =>
      (origin === "all" || skillScope(s) === origin) &&
      skillSearchText(s, tr).includes(query),
  );
  return (
    <section className="skillManager">
      <IssueView issue={error ?? issue} />
      {message && <p role="status">{tr(message)}</p>}
      {plan ? (
        <>
          <strong>{plan.name}</strong>
          <code>{plan.path}</code>
          {plan.request.op === "install" ? (
            <>
              <p>
                {tr(
                  "将复制以下文件到用户技能目录，所有项目均可发现。请核对来源、技能指令和附带脚本",
                )}
              </p>
              <ul>
                {plan.files?.map((f) => (
                  <li key={f.path}>
                    {f.path} · {f.size} B {f.executable && tr(" · 可执行")}
                  </li>
                ))}
              </ul>
              <pre>{plan.markdown}</pre>
            </>
          ) : (
            <p>{tr("将更新本机用户配置，影响使用此技能路径的新会话")}</p>
          )}
          <button
            className="solid"
            disabled={busy || pending || !!issue}
            onClick={() => submit(plan.request)}
          >
            {tr("确认")}{" "}
            {plan.request.op === "install"
              ? tr("安装")
              : plan.request.enabled
                ? tr("启用")
                : tr("停用")}
          </button>
          <button
            disabled={busy || pending || !!issue}
            onClick={() => preview(undefined)}
          >
            {tr("取消")}
          </button>
        </>
      ) : (
        <>
          <div className="skill-toolbar">
            <input
              aria-label={tr("筛选本地技能")}
              placeholder={tr("搜索本地技能")}
              value={term}
              onChange={(e) => search(e.target.value)}
            />
            <ChoiceMenu
              value={origin}
              label={tr("技能来源筛选")}
              choices={[
                ["all", tr("全部技能来源")],
                ["repo", tr("项目技能")],
                ["user", tr("用户技能")],
                ["plugin", tr("插件技能")],
                ["system", tr("系统技能")],
                ["admin", tr("管理员技能")],
                ["unknown", tr("未知技能来源")],
              ]}
              change={chooseOrigin}
            />
          </div>
          <details className="skill-install">
            <summary>{tr("安装项目技能")}</summary>
            <label>
              {tr("项目内技能目录")}{" "}
              <input
                placeholder={tr("例如 skills/review，留空表示项目根目录")}
                value={source}
                onChange={(e) => edit(e.target.value)}
              />
            </label>
            <button
              disabled={busy || pending || !!issue}
              onClick={() => submit({ op: "install", source })}
            >
              {tr("预览安装")}
            </button>
          </details>
          {data ? (
            <>
              {!!data.errors && (
                <p role="alert">
                  {tr("CLI 报告")} {data.errors}{" "}
                  {tr("个技能加载错误，请检查 SKILL.md 及目录权限")}
                </p>
              )}
              {skills?.map((s) => (
                <article key={s.id}>
                  <div>
                    <strong>{s.name}</strong>
                    {s.description && <p>{s.description}</p>}
                    <small>
                      {skillOrigin(s, tr)} ·{" "}
                      {s.enabled ? tr("已启用") : tr("已停用")}
                    </small>
                  </div>
                  {s.mutable ? (
                    <button
                      disabled={busy || pending || !!issue}
                      onClick={() =>
                        submit({
                          op: "toggle",
                          id: s.id,
                          enabled: !s.enabled,
                        })
                      }
                    >
                      {s.enabled ? tr("停用") : tr("启用")}
                    </button>
                  ) : (
                    <small>
                      {tr(s.pluginId ? "由插件管理" : "由系统管理")}
                    </small>
                  )}
                </article>
              ))}
              {!skills?.length && (
                <p>
                  {query || origin !== "all"
                    ? tr("没有匹配的技能")
                    : tr("当前目录没有已发现的技能")}
                </p>
              )}
            </>
          ) : (
            !error && !issue && <p>{tr("正在读取本机技能…")}</p>
          )}
          <button onClick={back}>{tr("返回设置")}</button>
        </>
      )}
    </section>
  );
}
