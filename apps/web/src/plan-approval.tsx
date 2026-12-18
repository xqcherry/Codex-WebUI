import { useEffect, useState, type ReactNode } from "react";
import { post } from "./api";
import { useLocale } from "./i18n";
import { Item } from "./messages";

export function PlanApproval({
  cwd,
  threadId,
  busy,
  pending,
  approve,
}: {
  cwd: string;
  threadId: string;
  busy: boolean;
  pending?: ReactNode;
  approve: (expected: string) => void;
}) {
  const { t: tr } = useLocale();
  const [preview, show] = useState<{ markdown: string; expected: string }>();
  const [error, fail] = useState("");
  const [revision, read] = useState(0);
  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    post("approved-plan", { cwd, threadId }, signal)
      .then((result) => {
        if (!signal.aborted) show(result);
      })
      .catch((e: Error) => {
        if (!signal.aborted) fail(e.message);
      });
    return () => controller.abort();
  }, [cwd, threadId, revision]);
  if (pending) return <section className="defaultsPanel">{pending}</section>;
  return (
    <section className="defaultsPanel">
      <code>{cwd}</code>
      <p>
        {tr(
          "计划将交给同项目的新会话，在默认模式下开始实施。原对话和草稿不会改变",
        )}
      </p>
      {error && <p role="alert">{tr(error)}</p>}
      {preview ? (
        <>
          <Item item={{ type: "plan", text: preview.markdown }} />
          <button
            className="solid"
            disabled={busy}
            onClick={() => approve(preview.expected)}
          >
            {tr("确认并开始实施")}
          </button>
        </>
      ) : (
        !error && <small role="status">{tr("正在读取已完成的计划…")}</small>
      )}
      <button
        disabled={busy}
        onClick={() => {
          show(undefined);
          fail("");
          read((n) => n + 1);
        }}
      >
        {tr("重新读取")}
      </button>
    </section>
  );
}
