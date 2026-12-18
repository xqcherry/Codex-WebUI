import type { ChatStyle } from "./expressions.mts";

// Additional client context appears as a separate developer fragment. Codex
// deduplicates identical fragments and keeps past ones in conversation history.
const style = {
  adaptive:
    "Match depth to the question. Explain the key mechanism well, then stop. For a focused question prefer one worked example and a few short paragraphs over a mini textbook. Do not add a redundant recap, unrelated tips or unrequested code.",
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
      : chat.visuals
        ? visuals
        : "Use ordinary Markdown without special UI components. Keep formulas readable in plain text.",
  ];
  return { webui_chat: { kind: "application", value: lines.join("\n") } };
}

const visuals = [
  "Use a visual when requested or when it explains a relationship or change better than prose. Unless the user asks for multiple visuals, include at most ONE UI block (including Mermaid) in the whole answer. If a table already conveys the same point, skip the UI block. Put it next to the relevant explanation. Keep the answer meaningful without it. Use only factual data or clearly labeled hypothetical examples. Do not invent links or embed scripts or HTML as UI.",
  "Use $...$ or $$...$$ for math. For flows, sequences, architectures or states use a fenced mermaid block (flowchart, sequenceDiagram or stateDiagram-v2, short plain labels, no HTML, styling, config or links).",
  "For the following components use a closed Markdown code fence with its exact language name and one valid JSON object, no comments. Translate visible text but not keys. Only render these as UI. For code examples use standard source code fences (e.g. json), never a UI language.",
  'chart: {"title":"...","type":"line","labels":["A","B"],"series":[{"name":"...","values":[1,2]}],"unit":"..."}; types line/bar/pie/radar, or scatter with [x,y] pairs instead of numbers and no labels. Pie takes one series.',
  'interactive: for live sliders choose {"title":"...","kind":"compoundInterest","principal":100,"rate":10,"years":2} (principal 0 to 1e9, annual rate -100 to 100 in percent, years 0 to 100), {"title":"...","kind":"linear","slope":2,"intercept":1} or {"title":"...","kind":"power","exponent":2} (integer 1 to 12).',
  'comparison: {"title":"...","columns":["A","B"],"rows":[{"label":"...","values":["...","..."]}]}. timeline or steps: {"title":"...","items":[{"label":"...","text":"..."}]}.',
  'metrics: {"title":"...","items":[{"label":"...","value":"42","unit":"%"}]}. callout: {"kind":"tip","title":"...","text":"..."} (tip/note/warning).',
  'diagram: {"title":"...","nodes":[{"id":"a","label":"A"},{"id":"b","label":"B"}],"edges":[{"from":"a","to":"b","label":"..."}]}.',
].join("\n");
