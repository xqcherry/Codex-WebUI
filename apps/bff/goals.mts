import { z } from "zod";
import { Problem, type connectNative } from "./native.mts";

const objective = z.string().trim().min(1).max(4000);
export const goalOperation = z.discriminatedUnion("kind", [
  z.strictObject({ kind: z.literal("start"), objective }),
  z.strictObject({ kind: z.literal("resume") }),
  z.strictObject({ kind: z.literal("pause") }),
  z.strictObject({ kind: z.literal("clear") }),
  z.strictObject({ kind: z.literal("edit"), objective }),
]);
type Call = Awaited<ReturnType<typeof connectNative>>["call"];
const goalData = z.object({
  threadId: z.string().uuid(),
  objective: z.string(),
  status: z
    .enum([
      "active",
      "paused",
      "blocked",
      "usageLimited",
      "budgetLimited",
      "complete",
    ])
    .transform((status) =>
      status === "budgetLimited" ? ("usageLimited" as const) : status,
    ),
  timeUsedSeconds: z.number().int().nonnegative(),
  createdAt: z.number().int(),
  updatedAt: z.number().int(),
});
export type Goal = z.infer<typeof goalData>;

export function parseGoal(value: unknown, threadId: string) {
  const parsed = goalData.safeParse(value);
  if (!parsed.success || parsed.data.threadId !== threadId)
    throw new Problem("runtime.goalMismatch");
  return parsed.data;
}
export async function readGoal(call: Call, threadId: string) {
  const result = await call("thread/goal/get", { threadId });
  return result?.goal === null ? null : parseGoal(result?.goal, threadId);
}
