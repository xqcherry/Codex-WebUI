import { Code, Diff } from "./code";
export { Diff } from "./code";
import Markdown from "react-markdown";
import gfm from "remark-gfm";
import { useState } from "react";
import { Check, Copy, Terminal, FileDiff } from "lucide-react";
import { post } from "./api";
export function Item({ item: i }: { item: any }) {
  const [copied, copy] = useState(false);
  if (i.type === "userMessage")
    return (
      <div className="user">
        {i.content.map((c: any) => c.text || c.name || "[附件]").join("\n")}
      </div>
    );
  if (i.type === "agentMessage" || i.type === "plan")
    return (
      <article>
        <Markdown
          remarkPlugins={[gfm]}
          skipHtml
          components={{
            a: (props) => (
              <a {...props} target="_blank" rel="noopener noreferrer" />
            ),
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
        <button
          title="复制"
          onClick={() =>
            navigator.clipboard.writeText(i.text).then(() => {
              copy(true);
              setTimeout(() => copy(false), 1600);
            })
          }
        >
          {copied ? <Check /> : <Copy />}
        </button>
      </article>
    );
  if (i.type === "reasoning" && !i.summary?.length) return null;
  const file = i.type === "fileChange";
  return (
    <details open={i.status === "failed"}>
      <summary>
        {file ? <FileDiff /> : <Terminal />}
        {i.command ||
          i.tool ||
          i.summary?.join(" ") ||
          (file ? "文件修改" : i.type)}{" "}
        · {i.status}
      </summary>
      {file ? (
        i.changes.map((c: any) => (
          <section key={c.path}>
            {c.path}
            <Diff text={c.diff || ""} />
          </section>
        ))
      ) : (
        <pre>
          {i.aggregatedOutput ??
            JSON.stringify(i.type === "reasoning" ? i.summary : i, null, 2)}
        </pre>
      )}
    </details>
  );
}
export function Request({ req, cwd, title, fail }: any) {
  const [answers, set] = useState<Record<string, string>>({});
  const p = req.params,
    input = req.kind === "input";
  function submit(approve: boolean) {
    post("answer", { key: req.key, approve, answers }).catch(fail);
  }
  return (
    <div className="approval">
      <b>
        {input
          ? "需要回答"
          : req.kind === "file"
            ? "允许修改文件？"
            : "允许执行命令？"}
      </b>
      <p>
        {title} · {p.cwd || cwd}
      </p>
      {input ? (
        p.questions.map((q: any) => (
          <label key={q.id}>
            {q.question}
            {q.options?.map((o: any) => (
              <button
                key={o.label}
                onClick={() => set({ ...answers, [q.id]: o.label })}
              >
                {o.label} · {o.description}
              </button>
            ))}
            <input
              value={answers[q.id] || ""}
              onChange={(e) => set({ ...answers, [q.id]: e.target.value })}
            />
          </label>
        ))
      ) : (
        <>
          <pre>{p.command || p.grantRoot || p.itemId}</pre>
          {p.reason}
        </>
      )}
      <footer>
        <button onClick={() => submit(false)}>{input ? "取消" : "拒绝"}</button>
        <button className="solid" onClick={() => submit(true)}>
          {input ? "提交" : "仅允许一次"}
        </button>
      </footer>
    </div>
  );
}
