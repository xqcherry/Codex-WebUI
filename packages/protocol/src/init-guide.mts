// Shared to recognize a persisted native generation after reopening the thread.
export const initGuidePrompt = [
  "Generate a file named AGENTS.md that serves as a contributor guide for this repository.",
  "This is a read-only drafting turn. Inspect the current project without editing files or using the network.",
  "If AGENTS.md already exists in the working directory, do not modify it or return a replacement.",
  "Write concise, repository-specific Markdown for contributors. Verify the actual project structure, build and test commands, coding conventions, and any review or configuration practices from local files. Do not invent commands or expose credentials.",
  "The UI will preview and create the file separately. Return only the complete Markdown between <AGENTS_DRAFT> and </AGENTS_DRAFT>, on separate lines, without an outer code fence.",
].join("\n");

type NativeItem = {
  type?: string;
  text?: string;
  content?: { type?: string; text?: string }[];
};

export function guideTurn(items: readonly NativeItem[]) {
  const messages = items.filter((item) => item.type === "userMessage");
  const message = messages[0];
  return (
    messages.length === 1 &&
    message?.content?.length === 1 &&
    message.content[0]?.type === "text" &&
    message.content[0]?.text === initGuidePrompt
  );
}

export function guideMarkdown(items: readonly NativeItem[]) {
  const response = items.findLast((item) => item.type === "agentMessage")?.text;
  if (typeof response !== "string" || !guideTurn(items)) return;
  const result = /^<AGENTS_DRAFT>\r?\n([\s\S]+)\r?\n<\/AGENTS_DRAFT>$/.exec(
    response.trim(),
  );
  const markdown = result?.[1]?.trim();
  if (
    !markdown ||
    markdown.length > 120000 ||
    markdown.includes("\0") ||
    /<\/?AGENTS_DRAFT>/i.test(markdown)
  )
    return;
  return markdown + "\n";
}
