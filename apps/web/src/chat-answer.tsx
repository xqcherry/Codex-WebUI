import {
  createContext,
  memo,
  Suspense,
  useContext,
  useMemo,
  useRef,
  useLayoutEffect,
} from "react";
import type { Components } from "react-markdown";
import Markdown from "./markdown";
import gfm from "remark-gfm";
import math from "remark-math";
import parse from "remark-parse";
import { unified } from "unified";
import { Code } from "./code";
import { messageComponents, markdownUrl } from "./message-markdown";
import { inlineFiles } from "./resource-link";
import { ChatBoundary, chatChunk } from "./chat-boundary";
import { ProjectImage } from "./chat-images";
import { useLocale } from "./i18n";

const Formula = chatChunk(() => import("./chat-math"));
const Visual = chatChunk(() => import("./chat-block"));
const Raw = createContext({ text: "", streaming: false });
const supported = new Set([
  "chart",
  "mermaid",
  "interactive",
  "metrics",
  "comparison",
  "callout",
  "steps",
  "timeline",
  "diagram",
]);
const parser = unified().use(parse).use(gfm).use(math);

// Normalize common LaTeX delimiters outside of code only. In particular a
// shell command, a literal price and a fenced example must remain copyable.
function normalize(text: string) {
  if (!/\\[[(]|\$\$|\$\d/.test(text)) return text;
  const patches: { start: number; end: number; currency?: boolean }[] = [];
  type Node = {
    type: string;
    position?: { start: { offset?: number }; end: { offset?: number } };
    children?: Node[];
  };
  function visit(n: Node) {
    if (n.type === "inlineMath" && n.position) {
      const start = n.position.start.offset!,
        end = n.position.end.offset!;
      // remark-math pairs the two currency symbols in "$10 and $20".
      if (
        /^\$\d[\d,.]*[\s–—~至到-]/.test(text.slice(start, end)) &&
        /\d/.test(text[end] ?? "")
      )
        patches.push({ start, end, currency: true });
      return;
    }
    if (["code", "inlineCode", "html"].includes(n.type) && n.position) {
      patches.push({
        start: n.position.start.offset!,
        end: n.position.end.offset!,
      });
    } else n.children?.forEach(visit);
  }
  visit(parser.parse(text));
  function prose(value: string) {
    return value
      .replace(
        /\\\[([\s\S]*?)\\\]/g,
        (_, inner) => "\n$$\n" + inner.trim() + "\n$$\n",
      )
      .replace(/\\\(([^\n]+?)\\\)/g, (_, inner) => "$" + inner + "$")
      .replace(
        /^[ \t]*\$\$([^\n]+?)\$\$[ \t]*$/gm,
        (_, inner) => "$$\n" + inner + "\n$$",
      );
  }
  let result = "",
    i = 0;
  for (const p of patches) {
    result +=
      prose(text.slice(i, p.start)) +
      (p.currency
        ? text.slice(p.start, p.end).replaceAll("$", "\\$")
        : text.slice(p.start, p.end));
    i = p.end;
  }
  return result + prose(text.slice(i));
}

function Equation({
  value,
  display = false,
}: {
  value: string;
  display?: boolean;
}) {
  return (
    <ChatBoundary inline={!display} fallback={value}>
      <Suspense fallback={value}>
        <Formula value={value} display={display} />
      </Suspense>
    </ChatBoundary>
  );
}

const components: Components = {
  ...messageComponents,
  img: ({ src, alt }) => (
    <ProjectImage src={typeof src === "string" ? src : undefined} alt={alt} />
  ),
  code: ({ className, children }) =>
    className?.includes("math-inline") ? (
      <Equation value={String(children)} />
    ) : (
      <code className={className}>{children}</code>
    ),
  pre: function Block({ node, children }) {
    const { text, streaming } = useContext(Raw);
    const { t: tr } = useLocale();
    const code = node?.children[0];
    if (code?.type !== "element" || code.children[0]?.type !== "text")
      return <pre>{children}</pre>;
    const classes = String(code.properties.className ?? "");
    const language = classes.replace(/^language-/, "");
    const source = code.children[0].value.replace(/\n$/, "");
    const ordinary = <Code language={language} text={source} />;
    const equation = classes.includes("math-display");
    if (!equation && !supported.has(language)) return ordinary;
    const original = text.slice(
      node?.position?.start.offset,
      node?.position?.end.offset,
    );
    const marker = original.match(/^(\x60{3,}|~{3,}|\x24{2,})/)?.[1];
    const end = original.slice(original.lastIndexOf("\n") + 1).trim();
    const closed =
      marker &&
      original.includes("\n") &&
      end.startsWith(marker) &&
      [...end].every((c) => c === marker[0]);
    const loading = (
      <span role="status" className="rendering">
        {tr("正在排版…")}
      </span>
    );
    if (!closed) return streaming ? loading : ordinary;
    if (equation) return <Equation value={source} display />;
    if (!original.split("\n", 1)[0].trimEnd().endsWith(language))
      return ordinary;
    return (
      <ChatBoundary fallback={ordinary}>
        <Suspense fallback={loading}>
          <Visual key={language + source} language={language} source={source} />
        </Suspense>
      </ChatBoundary>
    );
  },
};

const Segment = memo(function Segment({
  body,
  streaming = false,
}: {
  body: string;
  streaming?: boolean;
}) {
  const text = useMemo(() => normalize(body), [body]);
  return (
    <Raw.Provider value={{ text, streaming }}>
      <Markdown
        components={components}
        remarkPlugins={[gfm, math, inlineFiles]}
        skipHtml
        urlTransform={markdownUrl}
      >
        {text}
      </Markdown>
    </Raw.Provider>
  );
});

// Freeze only complete top-level Markdown blocks. Reparse the active tail,
// never split a list, table or fence on a blank line in its contents.
export default function ChatAnswer({
  text,
  streaming,
}: {
  text: string;
  streaming: boolean;
}) {
  const last = useRef({
    parts: [] as string[],
    offset: 0,
    checked: 0,
    text: "",
  });
  const chunks = useMemo(() => {
    const old = last.current;
    const prev = text.startsWith(old.text)
      ? old
      : { parts: [], offset: 0, checked: 0 };
    const tail = text.slice(prev.offset);
    if (/^[ \t]*\[[^\n]+\]:/m.test(text))
      return { parts: [], offset: 0, checked: 0, text };
    if (
      !streaming ||
      tail.length < 280 ||
      text.length - prev.checked < 140 ||
      !tail.includes("\n\n")
    )
      return { ...prev, text };
    const tree = parser.parse(tail);
    const offset = tree.children.at(-1)?.position?.start.offset ?? 0;
    if (
      !offset ||
      !tail.slice(0, offset).endsWith("\n\n") ||
      tail.slice(0, offset).includes("\\[")
    )
      return { ...prev, text, checked: text.length };
    return {
      parts: [...prev.parts, tail.slice(0, offset)],
      offset: prev.offset + offset,
      checked: text.length,
      text,
    };
  }, [text, streaming]);
  useLayoutEffect(() => {
    last.current = chunks;
  }, [chunks]);
  return (
    <>
      {[...chunks.parts, text.slice(chunks.offset)].map((body, i) => (
        <Segment
          key={i}
          body={body}
          streaming={streaming && i === chunks.parts.length}
        />
      ))}
    </>
  );
}
