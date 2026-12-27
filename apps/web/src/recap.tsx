import Markdown from "react-markdown";
import gfm from "remark-gfm";
import { RefreshCw } from "lucide-react";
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
    <section className="recap-panel">
      <small>{tr("摘要在原生临时会话中生成，不压缩、不更改原对话")}</small>
      <div className="tool-body">
        {error && <p role="alert">{tr(error)}</p>}
        {data && (
          <>
            <h3>{tr("会话摘要")}</h3>
            <article className="markdown recap-result">
              <Markdown
                skipHtml
                remarkPlugins={[gfm]}
                components={{
                  img: () => null,
                  a: ({ children }) => <span>{children}</span>,
                }}
              >
                {data.summary}
              </Markdown>
            </article>
            {data.next_action && (
              <div className="recap-next">
                <b>{tr("建议下一步")}</b>
                <p>{data.next_action}</p>
              </div>
            )}
            {data.truncated && (
              <small>{tr("摘要基于有界的最近正文，较早内容未纳入")}</small>
            )}
          </>
        )}
        {!error && !data && (
          <div className="tool-empty" role="status">
            <RefreshCw className="task-refreshing" />
            {tr("正在生成会话摘要…")}
          </div>
        )}
      </div>
      <div className="tool-footer">
        {error || data ? (
          <button
            onClick={() => {
              fail("");
              show(undefined);
              retry((n) => n + 1);
            }}
          >
            <RefreshCw />
            {tr("重新生成摘要")}
          </button>
        ) : (
          <button onClick={close}>{tr("取消")}</button>
        )}
        {data && (
          <CopyButton
            label={tr("复制摘要")}
            text={[data.summary, data.next_action].filter(Boolean).join("\n\n")}
          />
        )}
      </div>
    </section>
  );
}
