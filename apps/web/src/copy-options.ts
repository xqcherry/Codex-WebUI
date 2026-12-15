import parse from "remark-parse";
import gfm from "remark-gfm";
import { unified } from "unified";
import type { Turn } from "./timeline";

const markdown = unified().use(parse).use(gfm).freeze();

type Option = {
  kind: "response" | "code" | "quote";
  body: string;
  language?: string;
};

export function latestResponse(turns?: Turn[], activeId?: string) {
  const turn = turns?.findLast(
    (row) =>
      row.id !== activeId &&
      row.status !== "inProgress" &&
      row.items.some(
        (item) => item.type === "agentMessage" && item.text?.trim(),
      ),
  );
  return turn?.items.findLast(
    (item) => item.type === "agentMessage" && item.text?.trim(),
  )?.text;
}

export function copyOptions(text: string): Option[] {
  if (!text.trim()) return [];
  const options: Option[] = [{ kind: "response", body: text }];
  // Use the same Markdown syntax as chat rendering. Parsing only on open
  // avoids reprocessing streamed deltas and preserves source order.
  const source = text.replace(/\r\n?/g, "\n");
  type Node = ReturnType<typeof markdown.parse>["children"][number];
  function visit(node: Node, quoted = false) {
    const offset = node.position?.start.offset;
    if (
      node.type === "code" &&
      node.value &&
      offset !== undefined &&
      /^(?:`{3,}|~{3,})/.test(source.slice(offset, offset + 3))
    ) {
      options.push({
        kind: "code",
        body: node.value + "\n",
        language: node.lang ?? undefined,
      });
    }
    if (node.type === "blockquote" && node.position && !quoted) {
      const { start, end } = node.position;
      if (start.offset !== undefined && end.offset !== undefined) {
        const prefix = new RegExp("^[ \\t]{0," + (start.column - 1) + "}");
        const body = source
          .slice(start.offset, end.offset)
          .split("\n")
          .map((line, i) =>
            (i ? line.replace(prefix, "") : line).replace(
              /^[ \t]{0,3}>[ \t]?/,
              "",
            ),
          )
          .join("\n");
        if (body.trim()) options.push({ kind: "quote", body: body + "\n" });
      }
    }
    if ("children" in node)
      for (const child of node.children)
        visit(child as Node, quoted || node.type === "blockquote");
  }
  for (const block of markdown.parse(source).children) visit(block);
  return options;
}
