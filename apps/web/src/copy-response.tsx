import { Copy, Quote, FileText, Code2 } from "lucide-react";
import { ToolEmpty } from "./tool-panel";
import { useMemo, useState } from "react";
import { copyOptions } from "./copy-options";
import { useLocale } from "./i18n";

export function CopyResponse({ text }: { text: string }) {
  const { t: tr } = useLocale();
  const options = useMemo(() => copyOptions(text), [text]);
  const [notice, setNotice] = useState("");
  async function copy(value: string) {
    try {
      await navigator.clipboard.writeText(value);
      setNotice("已复制");
    } catch {
      setNotice("复制失败，请手动选择");
    }
  }
  if (!options.length) return <ToolEmpty title={tr("没有可复制的回复")} />;
  return (
    <section className="copy-response">
      <ol className="tool-body">
        {options.map((option, index) => (
          <li key={index}>
            <button
              type="button"
              autoFocus={index === 0}
              onClick={() => void copy(option.body)}
              onKeyDown={(event) => {
                const move =
                  event.key === "ArrowDown"
                    ? 1
                    : event.key === "ArrowUp"
                      ? -1
                      : 0;
                if (!move) return;
                event.preventDefault();
                const row = event.currentTarget.parentElement;
                const next =
                  move === 1
                    ? row?.nextElementSibling
                    : row?.previousElementSibling;
                next?.querySelector("button")?.focus();
              }}
            >
              {option.kind === "response" ? (
                <FileText />
              ) : option.kind === "quote" ? (
                <Quote />
              ) : (
                <Code2 />
              )}
              <span>
                <strong>
                  {option.kind === "response"
                    ? tr("完整回复")
                    : option.kind === "quote"
                      ? tr("引文")
                      : option.language
                        ? option.language + " · " + tr("代码块")
                        : tr("代码块")}
                </strong>
                <small>
                  {option.body
                    .split("\n")
                    .find((line) => line.trim())
                    ?.slice(0, 160)}
                </small>
              </span>
              <Copy />
            </button>
          </li>
        ))}
      </ol>
      <p role="status">{tr(notice)}</p>
    </section>
  );
}
