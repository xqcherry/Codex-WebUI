import { useEffect, useState } from "react";
import { post } from "./api";
import { useLocale } from "./i18n";
import { CopyButton } from "./code";

type View = { summary: string; next_action: string | null; truncated: boolean };

export function Recap({
  cwd,
  threadId,
  model,
  effort,
  close,
}: {
  cwd: string;
  threadId: string;
  model?: string;
  effort?: string;
  close: () => void;
}) {
  const { t: tr, locale } = useLocale();
  const [data, show] = useState<View>();
  const [error, fail] = useState("");
  const [revision, retry] = useState(0);
  useEffect(() => {
    const controller = new AbortController();
    post("recap", { cwd, threadId, model, effort, locale }, controller.signal)
      .then((result) => {
        if (!controller.signal.aborted) show(result);
      })
      .catch((e: Error) => {
        if (!controller.signal.aborted) fail(e.message);
      });
    return () => controller.abort();
  }, [cwd, threadId, model, effort, locale, revision]);

  return (
    <section className="defaultsPanel recap-panel">
      <p>{tr("摘要在原生临时会话中生成，不压缩、不更改原对话。")}</p>
      {error && (
        <>
          <p role="alert">{tr(error)}</p>
          <button
            onClick={() => {
              fail("");
              show(undefined);
              retry((n) => n + 1);
            }}
          >
            {tr("重新生成摘要")}
          </button>
        </>
      )}
      {data ? (
        <>
          <b>{tr("会话摘要")}</b>
          <p className="recap-result">{data.summary}</p>
          {data.next_action && (
            <>
              <b>{tr("建议下一步")}</b>
              <p className="recap-result">{data.next_action}</p>
            </>
          )}
          {data.truncated && (
            <small>{tr("摘要基于有界的最近正文，较早内容未纳入。")}</small>
          )}
          <CopyButton
            text={[data.summary, data.next_action].filter(Boolean).join("\n\n")}
          />
        </>
      ) : (
        !error && (
          <div className="session-status-actions">
            <small role="status">{tr("正在生成会话摘要…")}</small>
            <button onClick={close}>{tr("取消")}</button>
          </div>
        )
      )}
    </section>
  );
}
