import { unified } from "unified";
import parse from "remark-parse";
import { z } from "zod";
import { Problem, type connectNative } from "./native.mts";
import { authorized } from "./projects.mts";
import { hash } from "./runtime.mts";
import type { Summary } from "../../packages/protocol/src/local-threads.mts";

const parser = unified().use(parse).freeze();
export function cleanTitle(text: string) {
  return text.trim().replace(/^#{1,6}(?:\s+|$)/, "").replace(/\s+#+$/, "")
    .replace(/[\r\n]+/g, " ").trim();
}
function automatic(text = "") {
  const title = cleanTitle(text);
  if (/^(?:计划|实施计划|执行计划|实现计划|方案|plan|implementation plan|implement (?:the )?plan)[.。:：]?$/i.test(title))
    return "";
  return Array.from(title).slice(0, 80).join("").trimEnd();
}
type Inline = { type: string; value?: string; children?: Inline[] };
function plain(node: Inline): string {
  if (node.type === "html") return "";
  return node.value ?? node.children?.map(plain).join("") ?? "";
}
export function suggestTitle(source: Pick<Summary, "name" | "preview">, markdown: string, locale?: string) {
  const name = automatic(source.name ?? "");
  if (name) return name;
  for (const block of parser.parse(markdown).children) {
    if (block.type !== "heading") continue;
    const heading = automatic(plain(block));
    if (heading) return heading;
  }
  return automatic(source.preview) || (locale === "en" ? "Plan implementation" : "计划实施");
}

export const approvedPlanRequest = z.strictObject({
  threadId: z.string().uuid(),
  expected: z.string().length(64),
  title: z.string().max(256).optional(),
});
const item = z.object({
  id: z.string().max(256),
  type: z.literal("plan"),
  text: z.string().trim().min(1).max(120000),
});
const turn = z.object({
  id: z.string().uuid(),
  status: z.literal("completed"),
  items: z.array(z.unknown()),
});
const prompt = z.string().trim().min(1).max(120000);

export async function lookupPlan(
  native: Awaited<ReturnType<typeof connectNative>>,
  visible: (id: string) => Promise<Summary>,
  threadId: string,
  cwd: string,
  locale?: string,
) {
  const state = native.state();
  if (!state.planApproval || !state.planMode)
    throw new Problem("runtime.planUnsupported");
  const source = await visible(threadId);
  if (source.archived || source.cwd !== cwd)
    throw new Problem("thread.planProject");
  await authorized(source.cwd);
  const { data } = await native.call("thread/turns/list", {
    threadId,
    sortDirection: "desc",
    itemsView: "full",
    limit: 1,
  });
  const latest = turn.safeParse(data?.[0]);
  if (!latest.success) throw new Problem("turn.planMissing");
  const chosen = latest.data.items.findLast(
    (value: any) => value?.type === "plan",
  );
  const plan = item.safeParse(chosen);
  if (!plan.success) throw new Problem("turn.planMissing");
  return {
    markdown: plan.data.text,
    suggestedTitle: suggestTitle(source, plan.data.text, locale),
    expected: hash(
      JSON.stringify([
        state.generation,
        source.cwd,
        source.id,
        latest.data.id,
        plan.data.id,
        plan.data.text,
      ]),
    ),
  };
}

export async function preparePlan(
  native: Awaited<ReturnType<typeof connectNative>>,
  threadId: string,
  markdown: string,
) {
  const response = await native.call("thread/prepareApprovedPlan", {
    threadId,
    markdown,
  });
  const result = prompt.safeParse(response?.prompt);
  if (!result.success) throw new Problem("runtime.planPrompt");
  return result.data;
}
