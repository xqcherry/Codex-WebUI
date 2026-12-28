import { z } from "zod";
import { store } from "./settings.mts";

const schema = z.strictObject({
  implementations: z.record(z.string().uuid(), z.strictObject({
    sourceThreadId: z.string().uuid(),
  })),
});
// store supplies the version 1 envelope and serializes concurrent updates.
const links = await store("plan-links", schema, { implementations: {} });
let indexed: z.infer<typeof schema> | undefined;
let sources = new Set<string>();

export function presentThread<T extends { id: string }>(thread: T) {
  const state = links.get();
  if (indexed !== state) {
    sources = new Set(Object.values(state.implementations).map(link => link.sourceThreadId));
    indexed = state;
  }
  const source = sources.has(thread.id);
  const planRole = state.implementations[thread.id]
    ? source ? "both" : "implementation"
    : source ? "source" : undefined;
  return planRole ? { ...thread, planRole } : thread;
}

export function linkPlan(id: string, sourceThreadId: string) {
  return links.update(({ implementations }) => ({
    implementations: { ...implementations, [id]: { sourceThreadId } },
  }));
}

export async function forgetPlans(ids: string[]) {
  if (!ids.some(id => links.get().implementations[id])) return;
  await links.update(({ implementations }) => {
    const remaining = { ...implementations };
    for (const id of ids) delete remaining[id];
    return { implementations: remaining };
  });
}
