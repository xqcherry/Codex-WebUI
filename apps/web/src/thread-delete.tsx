import { AppError, normalizeIssue } from "./issue";
import { issueOf, IssueView, useIssue, useResource } from "./issue-view";
import { useState } from "react";
import { post } from "./api";
import { useLocale } from "./i18n";

type Preview = {
  expected: string;
  threadId: string;
  title: string;
  cwd: string;
  archived: boolean;
  members: { id: string; title: string; scope: "side" | "child" }[];
};

export function ThreadDelete({
  id,
  hasDraft,
  memberHasDraft,
  close,
  deleted,
}: {
  id: string;
  hasDraft: boolean;
  memberHasDraft?: (id: string) => boolean;
  close: () => void;
  deleted: () => void;
}) {
  const { t: tr } = useLocale();
  const [revision, invalidate] = useState(0);
  const [busy, waiting] = useState(false);
  const [error, fail] = useIssue(id);
  const {
    data: preview,
    issue,
    pending,
  } = useResource<Preview>(
    id,
    (signal, observe) =>
      post("thread-delete", { op: "preview", threadId: id }, signal, observe),
    revision,
  );
  const blocked =
    busy ||
    pending ||
    !!issue ||
    hasDraft ||
    issueOf(error)?.recovery === "reconcile";
  const draftInMember = !!preview?.members.some((member) =>
    memberHasDraft?.(member.id),
  );
  async function remove() {
    if (
      !preview ||
      preview.threadId !== id ||
      hasDraft ||
      draftInMember ||
      blocked
    )
      return;
    waiting(true);
    fail();
    try {
      const result = await post("thread-delete", {
        op: "apply",
        threadId: id,
        expected: preview.expected,
      });
      if (!result.deleted.includes(id))
        throw new AppError("thread.deleteUnknown");
      deleted();
    } catch (e) {
      const problem = normalizeIssue(e);
      fail(problem);
      // Verify the scope, never repeat a destructive operation. An uncertain
      // result still requires checking the conversation before a new decision.
      if (
        problem?.code === "thread.deleteChanged" ||
        problem?.recovery === "reconcile"
      )
        invalidate((n) => n + 1);
    } finally {
      waiting(false);
    }
  }
  return (
    <section className="defaultsPanel delete-preview">
      {preview && (
        <>
          <header>
            <small>
              {tr("将删除的会话")} · {preview.members.length + 1}
            </small>
            <strong>{preview.title || tr("无标题会话")}</strong>
            <code>{preview.cwd}</code>
          </header>
          {preview.archived && <p>{tr("已归档")}</p>}
          <p className="delete-warning">
            {tr(
              "永久删除以下会话及其原生历史。此操作不可撤销，不会改动项目文件",
            )}
          </p>
          {!preview.archived && <small>{tr("保留历史可选择归档")}</small>}
          {preview.members.length > 0 && (
            <ul>
              {preview.members.map((row) => (
                <li key={row.id}>
                  {tr(row.scope === "side" ? "已保存旁问" : "子代理")} ·{" "}
                  {row.title || tr("无标题会话")}
                </li>
              ))}
            </ul>
          )}
          {draftInMember && (
            <p role="status">{tr("请先保存或移走关联会话的未发送草稿")}</p>
          )}
          {hasDraft && (
            <p role="status">{tr("请先保存或移走这条会话的未发送草稿")}</p>
          )}
        </>
      )}
      <IssueView issue={error ?? issue} />
      {pending && !issue && <p role="status">{tr("正在核对删除范围…")}</p>}
      <div className="tool-footer sticky-actions">
        <button disabled={busy} onClick={close}>
          {tr("取消")}
        </button>
        {preview && (
          <button
            className="deleteThreadButton"
            disabled={blocked || draftInMember}
            onClick={() => void remove()}
          >
            {tr(busy ? "正在核对删除结果…" : "确认永久删除")}
          </button>
        )}
      </div>
    </section>
  );
}
