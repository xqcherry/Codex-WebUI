import { Folder } from "lucide-react";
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
  }, [cwd, threadId]);
  if (pending) return <section className="defaultsPanel">{pending}</section>;
  return (
    <section className="plan-approval">
      <div className="plan-preview">
        <div className="plan-path">
          <Folder aria-hidden="true" />
          <code>{cwd}</code>
        </div>
        {error ? (
          <p role="alert">{tr(error)}</p>
        ) : preview ? (
          <Item item={{ type: "plan", text: preview.markdown }} />
        ) : (
          <small role="status">{tr("正在读取已完成的计划…")}</small>
        )}
      </div>
      {preview && (
        <footer className="tool-footer sticky-actions">
          <small>{tr("将在新会话中实施，保留原对话和草稿。")}</small>
          <button
            className="solid"
            disabled={busy}
            onClick={() => approve(preview.expected)}
          >
            {tr("确认并开始实施")}
          </button>
        </footer>
      )}
    </section>
  );
}
