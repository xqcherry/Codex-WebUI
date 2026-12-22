import { Code } from "./code";
import { defaultUrlTransform, type Components } from "react-markdown";
import { ResourceAnchor } from "./resource-view";
import { classifyLink } from "./resource-link";
export function markdownUrl(url: string, key: string) {
  return key === "href" &&
    classifyLink(url, location.origin).kind !== "external"
    ? url
    : defaultUrlTransform(url);
}
export const messageComponents: Components = {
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
};

export const planComponents: Components = {
  ...messageComponents,
  table: ({ node, ...props }) => (
    <div className="plan-table">
      <table {...props} />
    </div>
  ),
};
