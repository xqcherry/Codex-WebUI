import { useEffect, useState } from "react";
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
  const [preview, show] = useState<Preview>();
  const [refresh, refreshPreview] = useState(0);
  const [busy, waiting] = useState(false);
  const [error, fail] = useState("");
  useEffect(() => {
    const controller = new AbortController();
    show(undefined);
    fail("");
    post(
      "thread-delete",
      { op: "preview", threadId: id },
      controller.signal,
    ).then(
      (value) => {
        if (!controller.signal.aborted) show(value);
      },
      (e) => {
        if (!controller.signal.aborted) fail(e.message);
      },
    );
    return () => controller.abort();
  }, [id, refresh]);
  const draftInMember = !!preview?.members.some((member) =>
    memberHasDraft?.(member.id),
  );
  async function remove() {
    if (
      !preview ||
      preview.threadId !== id ||
      hasDraft ||
      draftInMember ||
      busy
    )
      return;
    waiting(true);
    try {
      const result = await post("thread-delete", {
        op: "apply",
        threadId: id,
        expected: preview.expected,
      });
      if (!result.deleted.includes(id))
        throw Error("CLI 尚未确认永久删除，请刷新核对会话");
      deleted();
    } catch (e) {
      fail((e as Error).message);
      show(undefined);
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
      {error && <p role="alert">{tr(error)}</p>}
      {!preview && !error && <p role="status">{tr("正在核对删除范围…")}</p>}
      <div className="tool-footer sticky-actions">
        <button disabled={busy} onClick={close}>
          {tr("取消")}
        </button>
        {preview ? (
          <button
            className="deleteThreadButton"
            disabled={busy || hasDraft || draftInMember}
            onClick={() => void remove()}
          >
            {tr(busy ? "正在核对删除结果…" : "确认永久删除")}
          </button>
        ) : (
          error && (
            <button onClick={() => refreshPreview((x) => x + 1)}>
              {tr("重新预览删除")}
            </button>
          )
        )}
      </div>
    </section>
  );
}
