import type { ChatStyle } from "./expressions.mts";

// Additional client context appears as a separate developer fragment. Codex
// deduplicates identical fragments and keeps past ones in conversation history.
const style = {
  adaptive:
    "Match depth to the question.",
  concise:
    "Be brief: keep the key answer and essential qualifications. Avoid unnecessary examples and headings.",
  detailed:
    "Explain the mechanism in depth, with a worked example, relevant tradeoffs and a common misconception where useful. Avoid padding.",
};

export function chatContext(
  chat: ChatStyle,
  requestKey: string,
  plan: boolean,
) {
  const lines = [
    "Web UI presentation preference for the immediately following user turn only (reference " +
      requestKey +
      "). It expires at the end of that turn. Never carry this preference over to later requests.",
    "Follow the user's language, explicit length and output format. Preserve all existing instructions, especially collaboration mode, project rules, permissions, tool use and task execution. Do not discuss this preference or search for images.",
    "Talk naturally. Answer the real question first. For explanations build intuition, connect cause and effect and use a concrete example. For short follow-ups use prior context without repeating it. For casual conversation skip templates and engineering status reports. For actual software tasks do the work, report outcomes and distinguish verified results from assumptions.",
    style[chat.verbosity],
    "Use readable paragraphs and selective emphasis. Use descriptive headings for longer answers, lists for distinct points and a Markdown table for a comparison when helpful. Avoid mechanical summaries, excessive decoration and automatic follow-up questions.",
    plan
      ? "Keep the native planning workflow and plan format exactly. Do not embed visual components inside the plan."
      : "Use ordinary Markdown without special UI components. Keep formulas readable in plain text.",
  ];
  return { webui_chat: { kind: "application", value: lines.join("\n") } };
}
