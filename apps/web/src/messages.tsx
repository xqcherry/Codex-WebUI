import { ArrowUpRight, GitFork } from "lucide-react";
import { useLocale } from "./i18n";
import { Activity, Change } from "./activity";
import { CopyButton } from "./code";
export { Diff } from "./code";
import Markdown from "react-markdown";
import {
  markdownUrl,
  messageComponents,
  planComponents,
} from "./message-markdown";
import { ChatBoundary, chatChunk } from "./chat-boundary";
import { inlineFiles } from "./resource-link";
import gfm from "remark-gfm";
import {
  createContext,
  useContext,
  memo,
  Suspense,
  useId,
  useState,
} from "react";
import { ChatImage } from "./chat-images";
import type { Turn } from "./timeline";
import { post } from "./api";

const ChatAnswer = chatChunk(() => import("./chat-answer"));
export const ForkAction = createContext<((turnId: string) => void) | undefined>(
  undefined,
);

function ForkButton({ turnId }: { turnId: string }) {
  const fork = useContext(ForkAction);
  const { t } = useLocale();
  const label = t("从此回复创建分支");
  return fork ? (
    <button
      type="button"
      className="fork-reply"
      title={label}
      aria-label={label}
      onClick={() => fork(turnId)}
    >
      <GitFork aria-hidden="true" />
    </button>
  ) : null;
}

export const Item = memo(function Item({
  item: i,
  forkTurnId,
  pending,
  chat,
  streaming,
  partial,
  openPlanPreview,
}: {
  item: any;
  forkTurnId?: string;
  chat?: Turn["chat"];
  streaming?: boolean;
  partial?: boolean;
  openPlanPreview?: () => void;
  pending?: boolean;
}) {
  const { t: tr } = useLocale();
  if (i.type === "enteredReviewMode")
    return (
      <b>
        {tr("开始审查 ·")} {i.review}
      </b>
    );
  if (i.type === "exitedReviewMode")
    return (
      <section>
        <b>{tr("审查结果")}</b>
        <Item item={{ type: "agentMessage", text: i.review }} />
      </section>
    );
  if (i.type === "userMessage") {
    const text = i.content
      .filter((c: any) => c.type === "text" || (!c.type && c.text))
      .map((c: any) => c.text)
      .join("\n");
    return (
      <>
        <div className={chat ? "user chat-user" : "user"}>
          {i.content.map((c: any, n: number) =>
            c.type === "image" &&
            /^data:image\/(png|jpeg|webp);base64,/.test(c.url) ? (
              chat ? (
                <ChatImage key={n} src={c.url} alt={tr("图片附件")} />
              ) : (
                <img key={n} src={c.url} alt={tr("图片附件")} loading="lazy" />
              )
            ) : (
              <span key={n}>{c.text ?? c.name ?? tr("[附件]")}</span>
            ),
          )}
        </div>
        {text && (
          <div className="user-actions">
            <CopyButton text={text} label="复制消息" />
          </div>
        )}
      </>
    );
  }
  if (i.type === "agentMessage" || i.type === "plan")
    return (
      <article
        className={
          i.type === "plan"
            ? "markdown proposed-plan"
            : chat
              ? "markdown chat-answer"
              : "markdown"
        }
      >
        {partial && (
          <small className="partial-reply">
            {tr("未完成的回复，仅在当前页面保留")}
          </small>
        )}
        {i.type === "plan" && <b>{tr("建议计划")}</b>}
        {chat?.visuals && i.type === "agentMessage" ? (
          <ChatBoundary fallback={<div className="chat-raw">{i.text}</div>}>
            <Suspense
              fallback={
                <span className="rendering" role="status">
                  {tr("正在排版…")}
                </span>
              }
            >
              <ChatAnswer text={i.text || ""} streaming={!!streaming} />
            </Suspense>
          </ChatBoundary>
        ) : (
          <Markdown
            remarkPlugins={[gfm, inlineFiles]}
            skipHtml
            urlTransform={markdownUrl}
            components={i.type === "plan" ? planComponents : messageComponents}
          >
            {i.text}
          </Markdown>
        )}
        {i.type === "plan" ? (
          <div className="plan-actions">
            <CopyButton text={i.text} label="复制计划" showLabel />
            {openPlanPreview && (
              <button
                type="button"
                className="plan-implement"
                aria-label={tr("在新会话实施计划")}
                title={tr("在新会话实施计划")}
                onClick={openPlanPreview}
              >
                {tr("实施计划")}
                <ArrowUpRight aria-hidden="true" />
              </button>
            )}
          </div>
        ) : (
          !(chat && streaming) && (
            <>
              <CopyButton text={i.text} />
              {forkTurnId && <ForkButton turnId={forkTurnId} />}
            </>
          )
        )}
      </article>
    );
  return <Activity item={i} pending={pending} />;
});
export function Request({ req, cwd, title, fail }: any) {
  const { t: tr } = useLocale();
  const heading = useId();
  const [pending, wait] = useState(false);
  const [answers, set] = useState<Record<string, string>>({});
  const p = req.params,
    input = req.kind === "input",
    permissions = req.kind === "permissions",
    fs = p.permissions?.fileSystem;
  function submit(approve: boolean) {
    wait(true);
    post("answer", { key: req.key, approve, answers }).catch((e) => {
      wait(false);
      fail(e);
    });
  }
  return (
    <div className="approval" role="group" aria-labelledby={heading}>
      <div
        className="approval-body"
        tabIndex={0}
        role="region"
        aria-labelledby={heading}
      >
        <b id={heading}>
          {input
            ? tr("需要回答")
            : permissions
              ? tr("仅在本轮授予以下权限？")
              : req.kind === "file"
                ? tr("允许修改文件？")
                : tr("允许执行命令？")}
        </b>
        <p>
          {title} · {p.cwd || cwd}
        </p>
        {input ? (
          p.questions.map((q: any) => (
            <fieldset key={q.id}>
              <legend>{q.header}</legend>
              {q.question}
              {q.options?.map((o: any) => (
                <button
                  key={o.label}
                  aria-pressed={answers[q.id] === o.label}
                  className={answers[q.id] === o.label ? "active" : ""}
                  onClick={() => set({ ...answers, [q.id]: o.label })}
                >
                  {o.label} · {o.description}
                </button>
              ))}
              {(!q.options?.length || q.isOther) && (
                <input
                  aria-label={q.question}
                  type={q.isSecret ? "password" : "text"}
                  autoComplete="off"
                  value={answers[q.id] || ""}
                  onChange={(e) => set({ ...answers, [q.id]: e.target.value })}
                />
              )}
            </fieldset>
          ))
        ) : (
          <>
            {permissions && (
              <div className="permissions">
                {p.permissions.network?.enabled && (
                  <strong>{tr("允许访问网络")}</strong>
                )}
                {fs?.read?.map((path: string) => (
                  <div key={path}>
                    {tr("读取 ·")} {path}
                  </div>
                ))}
                {fs?.write?.map((path: string) => (
                  <div key={path}>
                    {tr("写入 ·")} {path}
                  </div>
                ))}
                {fs?.entries?.map((e: any, i: number) => (
                  <div key={i}>
                    {e.access === "read"
                      ? tr("读取")
                      : e.access === "write"
                        ? tr("写入")
                        : tr("禁止")}{" "}
                    · {e.path.path}
                  </div>
                ))}
                <p>{tr("授权会影响本轮内后续操作，轮次结束即失效")}</p>
              </div>
            )}
            {p.command && <pre>{p.command}</pre>}
            {p.kind === "writeStdin" && (
              <strong>{tr("向运行中的进程发送输入")}</strong>
            )}
            {p.networkApprovalContext && (
              <p>
                {tr("网络访问 ·")} {p.networkApprovalContext.protocol} ·{" "}
                {p.networkApprovalContext.host}
              </p>
            )}
            {p.changes?.map((c: any, n: number) => (
              <Change key={n} change={c} />
            ))}
            {p.reason}
          </>
        )}
      </div>
      <footer>
        <button disabled={pending} onClick={() => submit(false)}>
          {input ? tr("取消") : tr("拒绝")}
        </button>
        <button
          disabled={
            pending ||
            (input && p.questions.some((q: any) => !answers[q.id]?.trim()))
          }
          className="solid"
          onClick={() => submit(true)}
        >
          {input
            ? tr("提交")
            : permissions
              ? tr("仅本轮允许")
              : tr("仅允许一次")}
        </button>
      </footer>
    </div>
  );
}
