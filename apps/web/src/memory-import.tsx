import { IssueView, useIssue } from "./issue-view";
import { ImportWizard, type Operation } from "./import-wizard";
import { useState } from "react";
import { post } from "./api";
import { useLocale } from "./i18n";

type Candidate = { key: string; count: number };
type Preview = {
  expected: string;
  cwd: string;
  target: string;
  files: { path: string; size: number }[];
  replacing: boolean;
  removed: string[];
};
type Outcome = { key: string; count: number; backup?: string };

export function MemoryImport({ cwd, back }: { cwd: string; back: () => void }) {
  const { t: tr } = useLocale();
  const [data, show] = useState<{ rows: Candidate[]; incomplete: boolean }>();
  const [selected, choose] = useState("");
  const [plan, preview] = useState<Preview>();
  const [outcome, finish] = useState<Outcome>();
  const [error, fail] = useIssue();
  const [pending, wait] = useState<Operation>();
  const busy = !!pending;
  async function request(op: Operation, key?: string) {
    if (busy) return;
    wait(op);
    fail("");
    finish(undefined);
    try {
      if (op === "scan") {
        show(undefined);
        show(await post("memory-import", { op, cwd }));
      } else if (op === "preview" && key) {
        choose(key);
        preview(await post("memory-import", { op, cwd, key }));
      } else if (plan) {
        preview(undefined);
        show(undefined);
        finish(
          await post("memory-import", {
            op,
            cwd,
            key: selected,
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
  return (
    <section className="defaultsPanel project-import">
      <ImportWizard
        source="claude-code"
        target={cwd}
        count={data?.rows.length}
        preview={!!plan}
        done={!!outcome}
        pending={pending}
        action="扫描项目记忆"
        scan={() => void request("scan")}
      />
      <div className="import-intro">
        <p>
          {tr(
            "从 Claude Code 迁移当前项目的记忆。只迁移 Markdown 资源，不导入历史会话",
          )}
        </p>
      </div>
      <IssueView issue={error} />
      {!plan && data?.incomplete && (
        <p role="status">{tr("部分来源未通过校验，未列入可迁移清单")}</p>
      )}
      {!plan && data?.rows.length === 0 && (
        <p role="status">{tr("未找到能确认归属当前项目的 Claude Code 记忆")}</p>
      )}
      {!plan &&
        data?.rows.map(({ key, count }) => (
          <article key={key} className="service-row">
            <span>
              <code>{key}</code> · {tr("文件数")}：{count}
            </span>
            <button
              disabled={busy}
              onClick={() => void request("preview", key)}
            >
              {tr("预览记忆迁移")}
            </button>
          </article>
        ))}
      {plan && (
        <section aria-label={tr("记忆迁移预览")}>
          <h3>{tr("记忆迁移预览")}</h3>
          <p>
            <code>{selected}</code> → <code>{plan.target}</code>
          </p>
          <p>
            {tr("匹配项目")}：<code>{plan.cwd}</code>
          </p>
          <ul>
            {plan.files.map((file) => (
              <li key={file.path}>
                <code>{file.path}</code> · {file.size} B
              </li>
            ))}
          </ul>
          {plan.replacing && (
            <p>
              {tr(
                "将备份并替换之前从此来源导入的项目记忆副本，不会更改其他项目的记忆",
              )}
            </p>
          )}
          {!!plan.removed.length && (
            <p>
              {tr("新版副本不再包含")}：<code>{plan.removed.join(" · ")}</code>
            </p>
          )}
          <p>
            {tr(
              "本次临时启用 CLI 迁移功能，不启动模型或更改记忆设置。资源会进入原生整合队列",
            )}
          </p>
          <div className="session-status-actions import-actions">
            <button disabled={busy} onClick={() => preview(undefined)}>
              {tr("取消预览")}
            </button>
            <button
              className="solid"
              disabled={busy}
              onClick={() => void request("apply")}
            >
              {tr("确认迁移记忆")}
            </button>
          </div>
        </section>
      )}
      {outcome && (
        <p role="status">
          {tr("CLI 已确认项目记忆资源已导入")} · <code>{outcome.key}</code> ·{" "}
          {outcome.count}
          {outcome.backup && (
            <>
              {" "}
              · {tr("原副本备份")}：<code>{outcome.backup}</code>
            </>
          )}
        </p>
      )}
      <button disabled={busy} onClick={back}>
        {tr("返回设置")}
      </button>
    </section>
  );
}
