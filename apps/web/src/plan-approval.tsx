import { Folder } from "lucide-react";
import { useEffect, useState } from "react";
import { post } from "./api";
import { useLocale } from "./i18n";
import { Item } from "./messages";

export function PlanApproval({
  cwd,
  threadId,
  busy,
  submitting,
  check,
  checking,
  approve,
}: {
  cwd: string;
  threadId: string;
  busy: boolean;
  submitting: boolean;
  check?: () => void;
  checking: boolean;
  approve: (expected: string, title: string) => void;
}) {
  const { t: tr, locale } = useLocale();
  const [title, setTitle] = useState("");
  const [preview, show] = useState<{
    markdown: string;
    expected: string;
    suggestedTitle: string;
  }>();
  const [error, fail] = useState("");
  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    post("approved-plan", { cwd, threadId, locale }, signal)
      .then((result) => {
        if (!signal.aborted) {
          setTitle(result.suggestedTitle);
          show(result);
        }
      })
      .catch((e: Error) => {
        if (!signal.aborted) fail(e.message);
      });
    return () => controller.abort();
  }, [cwd, threadId, locale]);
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
          <>
            <label className="plan-name">
              {tr("新会话名称")}
              <input
                maxLength={256}
                value={title}
                placeholder={preview.suggestedTitle}
                onChange={(event) => setTitle(event.target.value)}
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
          <small>{tr("将在新会话中实施，保留原对话和草稿。")}</small>
          {check ? (
            <button className="solid" disabled={checking} onClick={check}>
              {tr("核对计划实施回执")}
            </button>
          ) : (
            <button
              aria-busy={submitting}
              className="solid"
              disabled={busy}
              onClick={() =>
                approve(
                  preview.expected,
                  title.trim() || preview.suggestedTitle,
                )
              }
            >
              {tr(submitting ? "正在实施…" : "确认并开始实施")}
            </button>
          )}
        </footer>
      )}
    </section>
  );
}
