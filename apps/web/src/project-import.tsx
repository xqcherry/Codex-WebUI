import { createIssue, type AppIssue } from "./issue";
import { IssueView, useIssue } from "./issue-view";
import { usePanels } from "./panel-cache";
import { ImportWizard, type Operation, type Source } from "./import-wizard";
import { useState } from "react";
import { post } from "./api";
import { useLocale } from "./i18n";

type Row = {
  key: string;
  kind:
    | "AGENTS_MD"
    | "SKILLS"
    | "COMMANDS"
    | "SUBAGENTS"
    | "CONFIG"
    | "HOOKS"
    | "MCP_SERVER_CONFIG";
  sourcePath: string;
  target: string;
  conflict: boolean;
  title?: string;
  unavailable?: boolean;
};
type Preview = {
  expected: string;
  rows: Array<
    Omit<Row, "conflict"> & {
      markdown?: string;
      sandbox?: string;
      hook?: { matcher?: string; count: number }[];
      files?: { path: string; executable: boolean }[];
      setting?: {
        fields: { path: string; value?: string }[];
        preserved: string[];
      };
      service?: {
        transport: "http" | "stdio";
        origin?: string;
        credentials: boolean;
      };
    }
  >;
};
const groupNames: Record<Row["kind"], string> = {
  AGENTS_MD: "指令",
  SKILLS: "技能",
  COMMANDS: "命令",
  SUBAGENTS: "子代理",
  CONFIG: "设置",
  HOOKS: "Hooks",
  MCP_SERVER_CONFIG: "MCP",
};
type Outcome = { key: string; target: string; done: boolean; issue?: AppIssue };

export function ProjectImport({
  cwd,
  openHooks,
  openPlugins,
  openUserSettings,
  openMemory,
  openSessions,
  back,
  openMcp,
}: (
  | {
      cwd: string;
      openHooks: () => void;
      openUserSettings: () => void;
      openMemory: () => void;
      openSessions: () => void;
      back?: never;
      openMcp?: never;
    }
  | {
      cwd?: undefined;
      openHooks: () => void;
      openUserSettings?: never;
      openMemory?: never;
      openSessions?: never;
      back: () => void;
      openMcp: () => void;
    }
) & {
  openPlugins: () => void;
}) {
  const { t: tr } = useLocale();
  const cache = usePanels();
  const user = cwd === undefined;
  const endpoint = user ? "user-settings-import" : "project-import";
  const [source, changeSource] = useState<Source>("claude-code");
  const [rows, show] = useState<Row[]>();
  const [chosen, choose] = useState<string[]>([]);
  const [preview, stage] = useState<Preview>();
  const [outcome, finish] = useState<Outcome[]>();
  const [pending, wait] = useState<Operation>();
  const busy = !!pending;
  const [error, fail] = useIssue();
  const [notices, announce] = useState<AppIssue[]>([]);
  const label = (row: Pick<Row, "key" | "kind" | "title" | "sourcePath">) => {
    if (row.kind === "AGENTS_MD") return tr(user ? "用户指令" : "项目指令");
    if (row.kind === "SKILLS") return row.key.slice(6);
    if (row.kind === "CONFIG") return tr(user ? "用户设置" : "项目设置");
    if (row.kind === "HOOKS")
      return tr(user ? "用户 Hook" : "项目 Hook") + " · " + row.title;
    if (row.kind === "MCP_SERVER_CONFIG")
      return tr("MCP 服务") + " · " + row.title;
    return (
      (row.kind === "COMMANDS"
        ? tr(user ? "用户命令" : "项目命令")
        : tr("子代理配置")) +
      " · " +
      (row.title ?? row.sourcePath.split("/").at(-1))
    );
  };

  function clear() {
    stage(undefined);
    finish(undefined);
    fail("");
  }
  async function request(op: Operation) {
    if (busy) return;
    wait(op);
    fail("");
    try {
      if (op === "scan") {
        stage(undefined);
        finish(undefined);
        choose([]);
        show(undefined);
        announce([]);
        const result = await post(endpoint, { op, cwd, source });
        show(result.rows);
        announce(result.issues ?? []);
      } else if (op === "preview") {
        stage(undefined);
        stage(await post(endpoint, { op, cwd, source, keys: chosen }));
      } else if (preview) {
        stage(undefined);
        finish(
          (
            await post(endpoint, {
              op,
              cwd,
              source,
              keys: chosen,
              expected: preview.expected,
            })
          ).rows,
        );
        cache.invalidate("defaults", "permission-profiles");
      }
    } catch (e) {
      fail(e);
    } finally {
      wait(undefined);
    }
  }

  const blocked = rows?.filter((row) => row.conflict || row.unavailable) ?? [];
  return (
    <section className="defaultsPanel project-import">
      <ImportWizard
        source={source}
        change={(value) => {
          changeSource(value);
          show(undefined);
          choose([]);
          announce([]);
          clear();
        }}
        target={cwd ?? "$CODEX_HOME"}
        count={rows?.length}
        preview={!!preview}
        done={!!outcome}
        pending={pending}
        action="扫描迁移项"
        scan={() => void request("scan")}
      />
      <div className="import-intro">
        <p>
          {tr(
            user
              ? "从用户目录迁移指令、技能、命令、子代理、设置、MCP 和 Hooks。仅导入选中且未有目标的文件，设置只补缺失项"
              : "先预览当前项目的 CLI 迁移结果，再确认写入；只补缺失设置或新增文件",
          )}
        </p>
      </div>
      <IssueView issue={error} />
      {notices.map((notice, i) => (
        <IssueView key={i} issue={notice} />
      ))}
      {rows?.length === 0 && !notices.length && (
        <p role="status">
          {tr(
            user
              ? "用户目录没有可识别的迁移来源"
              : "当前项目没有可识别的迁移来源",
          )}
        </p>
      )}
      {!!rows?.length && !preview && !outcome && (
        <>
          <fieldset disabled={busy || !!preview}>
            <legend>{tr("选择迁移项（每次最多 8 项）")}</legend>
            <div className="import-metrics">
              <small>
                {tr("可选择")} · {rows.length - blocked.length}
              </small>
              <small>
                {tr("不可迁移")} · {blocked.length}
              </small>
            </div>
            {Array.from(new Set(rows.map((row) => row.kind))).map((kind) => (
              <div className="import-group" key={kind}>
                <h4>
                  {tr(groupNames[kind])} ·{" "}
                  {rows.filter((r) => r.kind === kind).length}
                </h4>
                {rows
                  .filter((row) => row.kind === kind)
                  .map((row) => (
                    <label key={row.key} className="import-choice">
                      <input
                        type="checkbox"
                        className="panel-check"
                        disabled={
                          row.conflict ||
                          row.unavailable ||
                          (!chosen.includes(row.key) && chosen.length >= 8)
                        }
                        checked={chosen.includes(row.key)}
                        onChange={(e) => {
                          const checked = e.target.checked;
                          choose((old) =>
                            checked
                              ? [...old, row.key]
                              : old.filter((k) => k !== row.key),
                          );
                          clear();
                        }}
                      />
                      <span>
                        <strong>{label(row)}</strong>
                        <small>
                          <code>{row.sourcePath}</code>
                          {row.target && (
                            <>
                              {" "}
                              → <code>{row.target}</code>
                            </>
                          )}
                        </small>
                        {row.conflict && (
                          <small>{tr("已有目标，保留原件")}</small>
                        )}
                        {row.unavailable && (
                          <small>{tr("当前原生 CLI 不支持转换此项")}</small>
                        )}
                      </span>
                    </label>
                  ))}
              </div>
            ))}
          </fieldset>
          <div className="tool-footer sticky-actions">
            <small>
              {tr("已选择")} · {chosen.length} / 8
            </small>
            <button
              className="solid"
              disabled={busy || !chosen.length}
              onClick={() => void request("preview")}
            >
              {tr("预览所选迁移项")}
            </button>
          </div>
        </>
      )}
      {preview && (
        <section aria-label={tr("迁移预览")}>
          <h3>{tr("迁移预览")}</h3>
          {preview.rows.map((row) => (
            <details key={row.key}>
              <summary>
                {label(row)} · <code>{row.target}</code>
              </summary>
              <small>
                {tr("来源")} · <code>{row.sourcePath}</code>
              </small>
              {row.kind === "SUBAGENTS" && (
                <p>
                  {tr("生成配置的沙箱")} ·{" "}
                  {row.sandbox ? <code>{row.sandbox}</code> : tr("未显式设置")}
                </p>
              )}
              {row.markdown !== undefined && <pre>{row.markdown}</pre>}
              {row.hook && (
                <>
                  <p>{tr("导入不会信任或运行 Hook")}</p>
                  <ul>
                    {row.hook.map(({ matcher, count }, index) => (
                      <li key={index}>
                        {matcher && (
                          <>
                            <code>{matcher}</code> ·{" "}
                          </>
                        )}
                        {tr("命令数")}：{count}
                      </li>
                    ))}
                  </ul>
                </>
              )}
              {row.setting && (
                <>
                  <ul>
                    {row.setting.fields.map(({ path, value }) => (
                      <li key={path}>
                        <code>{path}</code> ·{" "}
                        {value === undefined ? (
                          tr("值已隐藏")
                        ) : (
                          <code>{value}</code>
                        )}
                      </li>
                    ))}
                  </ul>
                  {row.setting.preserved.length > 0 && (
                    <p>
                      {tr("保留已有配置项")} ·{" "}
                      <code>{row.setting.preserved.join(" · ")}</code>
                    </p>
                  )}
                </>
              )}
              {row.service && (
                <>
                  <p>
                    {row.service.transport === "http"
                      ? row.service.origin
                      : tr("本地进程")}
                  </p>
                  <p>{tr("迁移后默认停用；可在 MCP 设置中单独启用")}</p>
                  {row.service.credentials && (
                    <p>{tr("认证和环境变量值已隐藏")}</p>
                  )}
                </>
              )}
              {row.files && row.files.length > (row.hook ? 0 : 1) && (
                <ul>
                  {row.files.map((file) => (
                    <li key={file.path}>
                      <code>{file.path}</code>
                      {file.executable ? " · " + tr("可执行文件") : ""}
                    </li>
                  ))}
                </ul>
              )}
            </details>
          ))}
          <div className="session-status-actions import-actions">
            <button disabled={busy} onClick={() => stage(undefined)}>
              {tr("取消预览")}
            </button>
            <button
              className="solid"
              disabled={busy}
              onClick={() => void request("apply")}
            >
              {tr("确认迁移所选项")}
            </button>
          </div>
        </section>
      )}
      {outcome && (
        <section aria-label={tr("迁移结果")}>
          <h3>{tr("迁移结果")}</h3>
          <div className="import-metrics">
            <b>
              {tr("已迁移")} · {outcome.filter((r) => r.done).length}
            </b>
            <b>
              {tr("失败")} · {outcome.filter((r) => !r.done).length}
            </b>
            <b>
              {tr("跳过")} · {blocked.length}
            </b>
          </div>
          {!!blocked.length && (
            <details>
              <summary>{tr("不可迁移")}</summary>
              {blocked.map((r) => (
                <p key={r.key}>
                  {label(r)} ·{" "}
                  {tr(
                    r.conflict
                      ? "已有目标，保留原件"
                      : "当前原生 CLI 不支持转换此项",
                  )}
                </p>
              ))}
            </details>
          )}
          {outcome.map((row) => {
            const item = rows?.find((candidate) => candidate.key === row.key);
            return (
              <p key={row.key} role={row.done ? "status" : undefined}>
                {row.done ? (
                  tr("已迁移")
                ) : (
                  <IssueView
                    issue={row.issue ?? createIssue("integration.importWrite")}
                  />
                )}{" "}
                · {item && <>{label(item)} · </>}
                <code>{row.target}</code>
              </p>
            );
          })}
          {outcome.some((row) => row.done && row.key.startsWith("hook:")) && (
            <>
              <p>
                {tr(
                  "已验证导入的 Hook 仍未信任。在 Hooks 页面核对命令后，可单独授予信任",
                )}
              </p>
              <button onClick={openHooks}>{tr("打开 Hooks 与扩展")}</button>
            </>
          )}
          {openMcp &&
            outcome.some((row) => row.done && row.key.startsWith("mcp:")) && (
              <button onClick={openMcp}>{tr("打开 MCP 服务配置")}</button>
            )}
        </section>
      )}
      {!preview && (
        <footer className="tool-footer import-links">
          <small>{tr("其他迁移")}</small>
          <button disabled={busy} onClick={openPlugins}>
            {tr("用户插件迁移")}
          </button>
          {openUserSettings && (
            <button disabled={busy} onClick={openUserSettings}>
              {tr("用户设置迁移")}
            </button>
          )}
          {openMemory && (
            <button disabled={busy} onClick={openMemory}>
              {tr("项目记忆迁移")}
            </button>
          )}
          {openSessions && (
            <button disabled={busy} onClick={openSessions}>
              {tr("历史会话迁移")}
            </button>
          )}
          {back && (
            <button disabled={busy} onClick={back}>
              {tr("返回设置")}
            </button>
          )}
        </footer>
      )}
    </section>
  );
}
