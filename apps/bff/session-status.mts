import { z } from "zod";
import { approvalName } from "./review.mts";
import { tierName } from "./models.mts";

const text = (value: unknown) =>
  typeof value === "string" ? value.slice(0, 256) || undefined : undefined;
const paths = (value: unknown) =>
  Array.isArray(value)
    ? value
        .filter(
          (v): v is string =>
            typeof v === "string" && v.length <= 4096 && v.startsWith("/"),
        )
        .slice(0, 32)
    : undefined;
export function turnDetails(state: any) {
  return {
    provider: text(state.modelProvider),
    runtimeRoots: paths(state.runtimeWorkspaceRoots),
    additionalWritableRoots:
      state.sandbox?.type === "workspaceWrite"
        ? paths(state.sandbox.writableRoots)
        : undefined,
    instructionSources: paths(state.instructionSources),
    networkAccess:
      typeof state.sandbox?.networkAccess === "boolean"
        ? state.sandbox.networkAccess
        : undefined,
  };
}
export type TurnDetails = ReturnType<typeof turnDetails>;
export function configStatus(config: any) {
  return {
    provider: text(config.model_provider),
    model: text(config.model),
    effort: text(config.model_reasoning_effort),
    serviceTier: tierName(config.service_tier),
    profile: text(config.default_permissions),
    sandbox: text(config.sandbox_mode),
    policy: approvalName(config.approval_policy) ?? undefined,
    reviewer: text(config.approvals_reviewer),
  };
}

const count = z.number().int().nonnegative();
const breakdown = z.object({
  totalTokens: count,
  inputTokens: count,
  outputTokens: count,
  cachedInputTokens: count.optional(),
  reasoningOutputTokens: count.optional(),
});
const usage = z.object({
  total: breakdown,
  last: breakdown,
  modelContextWindow: count.positive().nullable().optional(),
});

export function observedTurn(
  run: {
    turnId: string;
    statusDetails?: TurnDetails;
    model?: string;
    actualModel?: string;
    effort?: string;
    mode?: string;
    sandbox?: string;
    policy?: string;
    reviewer?: string;
    profile?: string;
    serviceTier?: string;
    compacting?: boolean;
    reviewing?: boolean;
    queued?: number;
    usage?: unknown;
  },
  state: string,
) {
  const tokens = usage.safeParse(run.usage);
  return {
    id: run.turnId || undefined,
    state,
    kind: run.reviewing ? "review" : run.compacting ? "compact" : "chat",
    model:
      run.reviewing || run.compacting
        ? undefined
        : text(run.actualModel ?? run.model),
    requestedModel: run.actualModel ? text(run.model) : undefined,
    effort: run.reviewing || run.compacting ? undefined : text(run.effort),
    mode: text(run.mode),
    serviceTier: tierName(run.serviceTier),
    sandbox: text(run.sandbox),
    policy: text(run.policy),
    profile: text(run.profile),
    reviewer: text(run.reviewer),
    queued: run.queued ?? 0,
    ...run.statusDetails,
    tokens: tokens.success ? tokens.data : undefined,
  };
}
