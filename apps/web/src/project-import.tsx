import { useState } from "react";
import { post } from "./api";
import { useLocale } from "./i18n";

type Source = "claude-code" | "cursor";
type Row = {
  key: string;
  kind: "AGENTS_MD" | "SKILLS" | "COMMANDS" | "SUBAGENTS";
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
      markdown: string;
      sandbox?: string;
      files: { path: string; executable: boolean }[];
    }
  >;
};
type Outcome = { key: string; target: string; done: boolean; error?: string };

export function ProjectImport({ cwd }: { cwd: string }) {
  const { t: tr } = useLocale();
  const [source, changeSource] = useState<Source>("claude-code");
  const [rows, show] = useState<Row[]>();
  const [chosen, choose] = useState<string[]>([]);
  const [preview, stage] = useState<Preview>();
  const [outcome, finish] = useState<Outcome[]>();
  const [busy, wait] = useState(false);
  const [error, fail] = useState("");
  const label = (row: Pick<Row, "key" | "kind" | "title" | "sourcePath">) => {
    if (row.kind === "AGENTS_MD") return tr("项目指令");
    if (row.kind === "SKILLS") return row.key.slice(6);
    return (
      (row.kind === "COMMANDS" ? tr("项目命令") : tr("子代理配置")) +
      " · " +
      (row.title ?? row.sourcePath.split("/").at(-1))
    );
  };

  function clear() {
    stage(undefined);
    finish(undefined);
    fail("");
  }
  async function request(op: "scan" | "preview" | "apply") {
    if (busy) return;
    wait(true);
    fail("");
    try {
      if (op === "scan") {
        stage(undefined);
        finish(undefined);
        choose([]);
        show(undefined);
        show((await post("project-import", { op, cwd, source })).rows);
      } else if (op === "preview") {
        stage(undefined);
        stage(await post("project-import", { op, cwd, source, keys: chosen }));
      } else if (preview) {
        stage(undefined);
        finish(
          (
            await post("project-import", {
              op,
              cwd,
              source,
              keys: chosen,
              expected: preview.expected,
            })
          ).rows,
        );
      }
    } catch (e) {
      fail((e as Error).message);
    } finally {
      wait(false);
    }
  }

  return (
    <section className="defaultsPanel project-import">
      <p>
        {tr(
          "从当前项目迁移指令、技能、命令和子代理配置。先预览 CLI 转换结果，再确认写入；已有目标保持不变。",
        )}
      </p>
      <p>
        <code>{cwd}</code>
      </p>
      <div className="session-status-actions">
        <label>
          {tr("迁移来源")}{" "}
          <select
            aria-label={tr("迁移来源")}
            disabled={busy}
            value={source}
            onChange={(e) => {
              changeSource(e.target.value as Source);
              show(undefined);
              choose([]);
              clear();
            }}
          >
            <option value="claude-code">Claude Code</option>
            <option value="cursor">Cursor</option>
          </select>
        </label>
        <button disabled={busy} onClick={() => void request("scan")}>
          {tr("扫描迁移项")}
        </button>
      </div>
      {rows?.length === 0 && (
        <p role="status">{tr("当前项目没有可识别的迁移来源。")}</p>
      )}
      {!!rows?.length && !outcome && (
        <>
          <fieldset disabled={busy || !!preview}>
            <legend>{tr("选择迁移项（每次最多 8 项）")}</legend>
            {rows.map((row) => (
              <label key={row.key} className="import-choice">
                <input
                  type="checkbox"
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
                  {row.conflict && <small>{tr("已有目标，保留原件")}</small>}
                  {row.unavailable && (
                    <small>{tr("当前原生 CLI 不支持转换此项")}</small>
                  )}
                </span>
              </label>
            ))}
          </fieldset>
          {!preview && (
            <button
              disabled={busy || !chosen.length}
              onClick={() => void request("preview")}
            >
              {tr("预览所选迁移项")}
            </button>
          )}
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
              {row.kind === "SUBAGENTS" && (
                <p>
                  {tr("生成配置的沙箱")} ·{" "}
                  {row.sandbox ? <code>{row.sandbox}</code> : tr("未显式设置")}
                </p>
              )}
              <pre>{row.markdown}</pre>
              {row.files.length > 1 && (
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
          <div className="session-status-actions">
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
          {outcome.map((row) => (
            <p key={row.key} role={row.done ? "status" : "alert"}>
              {row.done ? tr("已迁移") : tr(row.error ?? "迁移文件写入失败")} ·{" "}
              <code>{row.target}</code>
            </p>
          ))}
        </section>
      )}
      {busy && <p role="status">{tr("正在核对迁移项…")}</p>}
      {error && <p role="alert">{tr(error)}</p>}
    </section>
  );
}
