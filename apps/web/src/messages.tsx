import { useLocale } from "./i18n";
import { Activity, Change } from "./activity";
import { Code, CopyButton } from "./code";
export { Diff } from "./code";
import Markdown, { defaultUrlTransform } from "react-markdown";
import { ResourceAnchor } from "./resource-view";
import { classifyLink, inlineFiles } from "./resource-link";
import gfm from "remark-gfm";
import { memo, useId, useState } from "react";

import { post } from "./api";
export const Item = memo(function Item({
  item: i,
  pending,
}: {
  item: any;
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
  if (i.type === "userMessage")
    return (
      <div className="user">
        {i.content.map((c: any, n: number) =>
          c.type === "image" &&
          /^data:image\/(png|jpeg|webp);base64,/.test(c.url) ? (
            <img key={n} src={c.url} alt={tr("图片附件")} loading="lazy" />
          ) : (
            <span key={n}>{c.text ?? c.name ?? tr("[附件]")}</span>
          ),
        )}
      </div>
    );
  if (i.type === "agentMessage" || i.type === "plan")
    return (
      <article className={i.type === "plan" ? "proposed-plan" : undefined}>
        {i.type === "plan" && <b>{tr("建议计划")}</b>}
        <Markdown
          remarkPlugins={[gfm, inlineFiles]}
          skipHtml
          urlTransform={(url, key) =>
            key === "href" &&
            classifyLink(url, location.origin).kind !== "external"
              ? url
              : defaultUrlTransform(url)
          }
          components={{
            a: ResourceAnchor,
            img: () => null,
            pre: ({ node, children }) => {
              const code = node?.children[0];
              if (code?.type !== "element" || code.children[0]?.type !== "text")
                return <pre>{children}</pre>;
              return (
                <Code
                  language={String(code.properties.className ?? "").replace(
                    /^language-/,
                    "",
                  )}
                  text={code.children[0].value.replace(/\n$/, "")}
                />
              );
            },
          }}
        >
          {i.text}
        </Markdown>
        <CopyButton text={i.text} />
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
                <p>{tr("授权会影响本轮内后续操作，轮次结束即失效。")}</p>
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
