import { useState, useEffect } from "react";
import { Check, Copy } from "lucide-react";
import type { highlight } from "./highlight";
export function Code({ text, language }: { text: string; language: string }) {
  const [copied, set] = useState(false),
    [tokens, update] = useState<Awaited<ReturnType<typeof highlight>>>();
  useEffect(() => {
    let active = true;
    update(undefined);
    if (!language || text.length > 80000) return;
    const timer = setTimeout(
      () =>
        import("./highlight")
          .then((m) => m.highlight(text, language.toLowerCase()))
          .then((rows) => {
            if (active) update(rows);
          })
          .catch(() => {}),
      120,
    );
    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, [text, language]);
  return (
    <div className="source">
      <div>
        <small>{language || "文本"}</small>
        <button
          title="复制代码"
          onClick={() =>
            navigator.clipboard.writeText(text).then(() => {
              set(true);
              setTimeout(() => set(false), 1600);
            })
          }
        >
          {copied ? <Check /> : <Copy />}
        </button>
      </div>
      <pre>
        {tokens
          ? tokens.map((line, i) => (
              <div key={i}>
                {line.length
                  ? line.map((t, j) => (
                      <span
                        key={j}
                        style={{
                          color: t.htmlStyle?.["--shiki-dark"]
                            ? "light-dark(" +
                              t.htmlStyle.color +
                              "," +
                              t.htmlStyle["--shiki-dark"] +
                              ")"
                            : t.color,
                        }}
                      >
                        {t.content}
                      </span>
                    ))
                  : " "}
              </div>
            ))
          : text}
      </pre>
    </div>
  );
}
export function Diff({ text }: { text: string }) {
  let old = 1,
    next = 1,
    inHunk = !text.startsWith("diff --git") && !text.startsWith("--- ");
  const lines = text.trimEnd().split("\n");
  if (lines.length > 10000) return <pre>{text}</pre>;
  return (
    <pre className="patch">
      {lines.map((line, i) => {
        if (line.startsWith("diff --git ")) inHunk = false;
        const match = line.match(/^@@ -(\d+)(?:,\d+)? \+(\d+)/);
        if (match) {
          old = Number(match[1]);
          next = Number(match[2]);
          inHunk = true;
          return (
            <div key={i} className="hunk">
              {line}
            </div>
          );
        }
        if (!inHunk) {
          if (line.startsWith("+++ "))
            return (
              <div key={i} className="filename">
                {line.slice(4).replace(/^b\//, "")}
              </div>
            );
          if (/^(diff --git |index |--- )/.test(line)) return null;
          return <div key={i}>{line}</div>;
        }
        const plus = line.startsWith("+"),
          minus = line.startsWith("-");
        return (
          <div key={i} className={plus ? "plus" : minus ? "minus" : ""}>
            <i>{plus ? "" : old++}</i>
            <i>{minus ? "" : next++}</i>
            {line}
          </div>
        );
      })}
    </pre>
  );
}
