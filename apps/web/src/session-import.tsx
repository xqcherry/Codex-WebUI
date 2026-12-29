import { createIssue, type AppIssue } from "./issue";
import { IssueView, useIssue } from "./issue-view";
import { ImportWizard, type Operation, type Source } from "./import-wizard";
import { useState } from "react";
import { post } from "./api";
import { useLocale } from "./i18n";

type Candidate = {
  key: string;
  title: string | null;
  file: string;
  size: number;
  update: boolean;
};
type Thread = { id: string; title: string | null; archived: boolean };
type Scan = {
  rows: Candidate[];
  recent: Thread[];
  maxSessions: number;
  maxSessionAgeDays: number;
  incomplete: boolean;
};
type Preview = { expected: string; rows: Candidate[] };
type Outcome = {
  rows: {
    key: string;
    title: string | null;
    done: boolean;
    threadId?: string;
    archived?: boolean;
    issue?: AppIssue;
  }[];
  notice?: string;
};

export function SessionImport({
  cwd,
  back,
  open,
}: {
  cwd: string;
  back: () => void;
  open: (threadId: string) => void;
}) {
  const { t: tr } = useLocale();
  const [source, switchSource] = useState<Source>("claude-code");
  const [data, show] = useState<Scan>();
  const [keys, select] = useState<string[]>([]);
  const [plan, preview] = useState<Preview>();
  const [outcome, finish] = useState<Outcome>();
  const [error, fail] = useIssue();
  const [pending, wait] = useState<Operation>();
  const busy = !!pending;
  const title = (value: string | null) => value || tr("无标题会话");
  function reset() {
    show(undefined);
    select([]);
    preview(undefined);
    finish(undefined);
    fail("");
  }
  async function run(op: Operation) {
    if (busy) return;
    wait(op);
    fail("");
    try {
      if (op === "scan") {
        reset();
        show(await post("session-import", { op, cwd, source }));
      } else if (op === "preview") {
        preview(await post("session-import", { op, cwd, source, keys }));
      } else if (plan) {
        preview(undefined);
        show(undefined);
        select([]);
        finish(
          await post("session-import", {
            op,
            cwd,
            source,
            keys,
            expected: plan.expected,
          }),
        );
      }
    } catch (e) {
      fail(e);
    } finally {
      wait(undefined);
    }
  }

  function details(row: Candidate) {
    return (
      <span>
        <strong>{title(row.title)}</strong>
        <small>
          <code>{row.file}</code> · {row.size} B ·{" "}
          {tr(row.update ? "同步到已有会话" : "导入为新会话")}
        </small>
      </span>
    );
  }

  return (
    <section className="defaultsPanel project-import">
      <ImportWizard
        source={source}
        change={(value) => {
          switchSource(value);
          reset();
        }}
        target={cwd}
        count={data?.rows.length}
        preview={!!plan}
        done={!!outcome}
        pending={pending}
        action="扫描历史会话"
        scan={() => void run("scan")}
      />
      <div className="import-intro">
        <p>
          {tr(
            "迁移属于当前项目的 Claude Code 或 Cursor 历史。预览显示会话标题和文件；完整对话在确认导入后打开",
          )}
        </p>
      </div>
      <IssueView issue={error} />
      {data && !plan && (
        <>
          <p>
            {tr("扫描范围：最近会话数")} {data.maxSessions} ·{" "}
            {tr("最长时间范围（天）")} {data.maxSessionAgeDays}
          </p>
          {data.incomplete && (
            <p role="status">{tr("部分会话来源未通过校验")}</p>
          )}
          {data.rows.length ? (
            <>
              <fieldset disabled={busy}>
                <legend>{tr("选择迁移项（每次最多 8 项）")}</legend>
                {data.rows.map((row) => (
                  <label className="import-choice" key={row.key}>
                    <input
                      type="checkbox"
                      className="panel-check"
                      checked={keys.includes(row.key)}
                      disabled={!keys.includes(row.key) && keys.length >= 8}
                      onChange={(e) =>
                        select(
                          e.target.checked
                            ? [...keys, row.key]
                            : keys.filter((key) => key !== row.key),
                        )
                      }
                    />
                    {details(row)}
                  </label>
                ))}
              </fieldset>
              <div className="tool-footer sticky-actions">
                <small>
                  {tr("已选择")} · {keys.length} / 8
                </small>
                <button
                  className="solid"
                  disabled={busy || !keys.length}
                  onClick={() => void run("preview")}
                >
                  {tr("预览所选迁移项")}
                </button>
              </div>
            </>
          ) : (
            <p role="status">{tr("当前项目没有待导入的历史会话")}</p>
          )}
          {!!data.recent.length && (
            <section aria-label={tr("最近导入的会话")}>
              <h3>{tr("最近导入的会话")}</h3>
              {data.recent.map((row) => (
                <article className="service-row" key={row.id}>
                  <span>
                    {title(row.title)} {row.archived && " · " + tr("已归档")}
                  </span>
                  <button disabled={busy} onClick={() => open(row.id)}>
                    {tr("打开会话")}
                  </button>
                </article>
              ))}
            </section>
          )}
        </>
      )}
      {plan && (
        <section aria-label={tr("历史会话迁移预览")}>
          <h3>{tr("历史会话迁移预览")}</h3>
          {plan.rows.map((row) => (
            <article className="service-row" key={row.key}>
              {details(row)}
            </article>
          ))}
          <p>
            {tr(
              "原生 CLI 会跳过已导入的相同内容。更新源会话时，只合并原生 CLI 能确认的新记录",
            )}
          </p>
          <div className="session-status-actions import-actions">
            <button disabled={busy} onClick={() => preview(undefined)}>
              {tr("取消预览")}
            </button>
            <button
              className="solid"
              disabled={busy}
              onClick={() => void run("apply")}
            >
              {tr("确认迁移会话")}
            </button>
          </div>
        </section>
      )}
      {outcome && (
        <section aria-label={tr("迁移结果")}>
          <h3>{tr("迁移结果")}</h3>
          {outcome.rows.map((row) => (
            <article className="service-row" key={row.key}>
              <span role={row.done ? "status" : undefined}>
                {title(row.title)} ·{" "}
                {row.done ? (
                  tr("已迁移")
                ) : (
                  <IssueView
                    issue={
                      row.issue ?? createIssue("integration.importUnconfirmed")
                    }
                  />
                )}
              </span>
              {row.threadId && (
                <button onClick={() => open(row.threadId!)}>
                  {tr("打开会话")}
                </button>
              )}
            </article>
          ))}
          {outcome.notice && <p role="status">{tr(outcome.notice)}</p>}
        </section>
      )}
      <button disabled={busy} onClick={back}>
        {tr("返回设置")}
      </button>
    </section>
  );
}
