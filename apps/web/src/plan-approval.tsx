import { IssueView, useResource } from "./issue-view";
import { Folder } from "lucide-react";
import { useState, type ReactNode } from "react";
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
  approve: (expected: string, title: string) => void;
}) {
  const { t: tr, locale } = useLocale();
  const key = JSON.stringify([cwd, threadId, locale]);
  const [draft, edit] = useState<{ key: string; value: string }>();
  const { data: preview, issue: error } = useResource<{
    markdown: string;
    expected: string;
    suggestedTitle: string;
  }>(
    key,
    (signal, observe) =>
      post("approved-plan", { cwd, threadId, locale }, signal, observe),
    0,
    { enabled: !pending },
  );
  const title =
    draft?.key === key ? draft.value : (preview?.suggestedTitle ?? "");
  if (pending) return <section className="defaultsPanel">{pending}</section>;
  return (
    <section className="plan-approval">
      <div className="plan-preview">
        <div className="plan-path">
          <Folder aria-hidden="true" />
          <code>{cwd}</code>
        </div>
        {error ? (
          <IssueView issue={error} />
        ) : preview ? (
          <>
            <label className="plan-name">
              {tr("新会话名称")}
              <input
                maxLength={256}
                value={title}
                placeholder={preview.suggestedTitle}
                onChange={(event) => edit({ key, value: event.target.value })}
                disabled={busy}
              />
            </label>
            <Item item={{ type: "plan", text: preview.markdown }} />
          </>
        ) : (
          <small role="status">{tr("正在读取已完成的计划…")}</small>
        )}
      </div>
      {preview && (
        <footer className="tool-footer sticky-actions">
          <small>{tr("将在新会话中实施，保留原对话和草稿")}</small>
          <button
            className="solid"
            disabled={busy}
            onClick={() => approve(preview.expected, title.trim() || preview.suggestedTitle)}
          >
            {tr("确认并开始实施")}
          </button>
        </footer>
      )}
    </section>
  );
}
