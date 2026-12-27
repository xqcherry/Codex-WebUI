import { useId, useMemo } from "react";
import ReactMarkdown, { type Components, type Options } from "react-markdown";
import { useLocale } from "./i18n";

const Table: Components["table"] = ({ node, ...props }) => (
  <div className="markdown-table">
    <table {...props} />
  </div>
);

export default function Markdown({ components, ...options }: Options) {
  const prefix = useId() + "-";
  const { locale } = useLocale();
  const Anchor = components?.a;
  // remark prefixes the references and targets, but not the heading or its IDREF.
  const label = prefix + "footnote-label";
  const overrides = useMemo<Components>(
    () => ({
      table: Table,
      h2: ({ node, id, ...props }) => (
        <h2 {...props} id={id === "footnote-label" ? label : id} />
      ),
      a: ({ node, href, ...props }) => {
        const ref = node?.properties.dataFootnoteRef != null;
        if (!ref && node?.properties.dataFootnoteBackref == null)
          return Anchor ? (
            <Anchor href={href}>{props.children}</Anchor>
          ) : (
            <span>{props.children}</span>
          );
        return (
          <a
            {...props}
            href={href}
            aria-describedby={ref ? label : undefined}
            onClick={(event) => {
              event.preventDefault();
              const target = document.getElementById(href?.slice(1) ?? "");
              if (
                !target ||
                !event.currentTarget.closest("article")?.contains(target)
              )
                return;
              if (ref) target.tabIndex = -1;
              target.focus({ preventScroll: true });
              target.scrollIntoView({ block: "nearest" });
            }}
          />
        );
      },
    }),
    [Anchor, label],
  );
  return (
    <ReactMarkdown
      {...options}
      components={{ ...components, ...overrides }}
      remarkRehypeOptions={{
        clobberPrefix: prefix,
        ...(locale === "zh-CN" && {
          footnoteLabel: "脚注",
          footnoteBackLabel: (index, occurrence) =>
            `返回脚注 ${index + 1} 的第 ${occurrence} 处引用`,
        }),
      }}
    />
  );
}
