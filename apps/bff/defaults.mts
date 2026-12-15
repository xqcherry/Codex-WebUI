import { z } from "zod";
import { dirname } from "node:path";
import { isDeepStrictEqual } from "node:util";
import {
  configFile,
  documentOf,
  replaceFields,
  exclusiveConfig,
} from "./config-file.mts";
import { hash } from "./runtime.mts";
import { Problem, type connectNative } from "./native.mts";
import { approvalName } from "./review.mts";
import { checkModel, checkFastTier, tierName } from "./models.mts";
import { permissionProfiles, permissionReviewers } from "./permissions.mts";

type Native = Awaited<ReturnType<typeof connectNative>>;
const fields = z.strictObject({
  model: z.string().min(1).max(240).optional(),
  model_reasoning_effort: z.string().min(1).max(32).optional(),
  service_tier: z.enum(["fast", "default"]).nullable().optional(),
  approval_policy: z.literal("deny-requests").optional(),
  sandbox_mode: z.literal("read-only").optional(),
  default_permissions: z.string().min(1).max(256).nullable().optional(),
  approvals_reviewer: z.enum(permissionReviewers).nullable().optional(),
});
const cwd = z.string().min(1).optional(),
  token = z.string().length(64);
export const defaultsRequest = z.discriminatedUnion("op", [
  z.strictObject({ cwd, op: z.literal("read") }),
  z.strictObject({
    cwd,
    op: z.literal("save"),
    patch: fields,
    version: token,
    expected: token.optional(),
  }),
  z.strictObject({
    cwd,
    op: z.literal("restore"),
    version: token,
    expected: token.optional(),
  }),
]);
type Request = z.infer<typeof defaultsRequest>;
type Layer = {
  name: {
    type: string;
    dotCodexFolder?: string;
    file?: string;
    profile?: string;
  };
  disabledReason?: string;
  config?: Record<string, unknown>;
  version: string;
};
const denied = {
  granular: {
    sandbox_approval: false,
    rules: false,
    skill_approval: false,
    request_permissions: false,
    mcp_elicitations: false,
  },
};
function summary(config: Record<string, unknown>) {
  const text = (x: unknown) => (typeof x === "string" ? x : "");
  return {
    model: text(config.model),
    model_reasoning_effort: text(config.model_reasoning_effort),
    service_tier:
      tierName(config.service_tier) === "priority"
        ? "fast"
        : (tierName(config.service_tier) ?? text(config.service_tier)),
    sandbox_mode: text(config.sandbox_mode),
    default_permissions: text(config.default_permissions),
    approvals_reviewer: text(config.approvals_reviewer),
    approval_policy: isDeepStrictEqual(
      structuredClone(config.approval_policy),
      denied,
    )
      ? "deny-requests"
      : (approvalName(config.approval_policy) ?? ""),
  };
}
function restorable(
  original: string | null,
  previous: string | null | undefined,
) {
  if (previous === undefined) return;
  const now = documentOf(original),
    old = documentOf(previous);
  // Never restore weaker permissions or unrelated settings through the model endpoint.
  const keep: Record<string, string | null> = {};
  for (const key of [
    "default_permissions",
    "approvals_reviewer",
    "service_tier",
  ]) {
    if (!isDeepStrictEqual(now[key], old[key])) {
      if (typeof now[key] === "string") keep[key] = now[key];
      else if (!Object.hasOwn(now, key)) keep[key] = null;
      else return;
    }
  }
  for (const [key, value] of [
    ["sandbox_mode", "read-only"],
    ["approval_policy", "deny-requests"],
  ]) {
    if (
      !isDeepStrictEqual(now[key], old[key]) &&
      summary(now)[key as keyof ReturnType<typeof summary>] === value
    )
      keep[key] = value;
  }
  const restored = Object.keys(keep).length
    ? replaceFields(previous, keep)
    : previous;
  const target = documentOf(restored);
  for (const key of ["model", "model_reasoning_effort"]) {
    delete now[key];
    delete target[key];
  }
  if (isDeepStrictEqual(now, target) && restored !== original) return restored;
}

export async function defaults(native: Native, a: Request) {
  const { cwd } = a;
  const file = await configFile(cwd);
  const load = async () => {
    const { config, layers } = await native.call("config/read", {
      cwd,
      includeLayers: true,
    });
    const layer = (layers as Layer[] | null)?.find((l) =>
      cwd
        ? l.name.type === "project" &&
          l.name.dotCodexFolder === dirname(file.path)
        : l.name.type === "user" &&
          !l.name.profile &&
          l.name.file === file.path,
    );
    return {
      effective: summary(config),
      enabled: !!layer && !layer.disabledReason,
      disabled: !!layer?.disabledReason,
      local: summary(layer?.config ?? {}),
      fastEnabled:
        native.state().fastMode && config.features?.fast_mode !== false,
      versions: layers?.map((l: Layer) => l.version),
    };
  };
  const state = await load();
  const { requirements } = await native.call("configRequirements/read", {});
  const allowed = (list: unknown, value: string) =>
    list == null || (Array.isArray(list) && list.includes(value));
  const current = state.effective;
  const namedSupported = !!native.state().permissionProfiles;
  const profiles = namedSupported
    ? (await permissionProfiles(native.call, cwd)).map((p) => ({
        ...p,
        allowed:
          p.allowed &&
          (!requirements?.defaultPermissions ||
            p.id === requirements.defaultPermissions),
      }))
    : [];
  const reviewers = namedSupported
    ? permissionReviewers.filter((v) =>
        allowed(requirements?.allowedApprovalsReviewers, v),
      )
    : [];
  const layer = summary(documentOf(file.original));
  const can = {
    named: namedSupported,
    serviceTier: !!native.state().serviceTiers,
    fastEnabled: state.fastEnabled,
    clearTier: !!native.state().serviceTiers && !!layer.service_tier,
    clearProfile:
      namedSupported &&
      !!layer.default_permissions &&
      !requirements?.defaultPermissions,
    clearReviewer: namedSupported && !!layer.approvals_reviewer,
    sandbox:
      !current.default_permissions &&
      !requirements?.defaultPermissions &&
      current.sandbox_mode !== "read-only" &&
      allowed(requirements?.allowedSandboxModes, "read-only"),
    approval:
      (!current.approval_policy || current.approval_policy === "on-request") &&
      (requirements?.allowedApprovalPolicies == null ||
        requirements.allowedApprovalPolicies.some((v: unknown) =>
          isDeepStrictEqual(v, denied),
        )),
  };
  const version = hash(
    JSON.stringify([
      file.version,
      state,
      can,
      profiles,
      reviewers,
      native.state().generation,
    ]),
  );
  const restore = restorable(file.original, file.previous);
  const view = {
    path: file.path,
    version,
    current,
    profiles,
    reviewers,
    can,
    disabled: state.disabled,
    layer,
    restore: restore !== undefined,
  };
  if (a.op === "read") return view;
  if (a.version !== version)
    throw new Problem("配置或原生策略已变化，请重新读取");
  if (state.disabled) throw new Problem("CLI 未启用此项目配置，未修改信任级别");
  let next: string | null;
  if (a.op === "restore") {
    if (restore === undefined) throw new Problem("没有匹配的配置备份");
    next = restore;
  } else {
    const { patch } = a;
    if (!Object.keys(patch).length) throw new Problem("请先选择设置");
    if (
      (patch.sandbox_mode && !can.sandbox) ||
      (patch.approval_policy && !can.approval) ||
      (patch.default_permissions !== undefined &&
        (patch.default_permissions === null
          ? !can.clearProfile
          : !profiles.some(
              (p) => p.id === patch.default_permissions && p.allowed,
            ))) ||
      (patch.approvals_reviewer !== undefined &&
        (patch.approvals_reviewer === null
          ? !can.clearReviewer
          : !reviewers.includes(patch.approvals_reviewer))) ||
      (patch.sandbox_mode && patch.default_permissions !== undefined)
    )
      throw new Problem("当前原生权限策略不允许此变更");
    if (patch.model || patch.model_reasoning_effort) {
      const name = patch.model || current.model;
      const effort =
        patch.model_reasoning_effort || current.model_reasoning_effort;
      await checkModel(
        native,
        name || undefined,
        effort || undefined,
        false,
        cwd,
      );
    }
    if (
      patch.service_tier !== undefined &&
      (!can.serviceTier || (patch.service_tier === null && !can.clearTier))
    )
      throw new Problem("此操作不支持选择服务档位");
    if (
      patch.service_tier === "fast" ||
      (patch.service_tier === undefined &&
        patch.model &&
        current.service_tier === "fast")
    )
      await checkFastTier(native, patch.model || current.model, cwd);
    next = replaceFields(file.original, patch);
  }
  if (next === file.original) throw new Problem("配置没有变化");
  const target = summary(documentOf(next));
  const changes = Object.entries(target)
    .filter(([k, v]) => v !== view.layer[k as keyof typeof target])
    .map(([key, value]) => ({
      key,
      value,
      from: view.layer[key as keyof typeof target],
    }));
  if (!changes.length) throw new Problem("没有可恢复的模型或推理变更");
  const expected = hash(JSON.stringify([version, a.op, next]));
  if (!a.expected) return { changes, expected, path: file.path };
  if (expected !== a.expected) throw new Problem("确认内容已变化，请重新预览");
  return exclusiveConfig(async () => {
    if (!isDeepStrictEqual(state, await load()))
      throw new Problem("原生设置已变化，请重新预览");
    await file.commit(next, async () => {
      const after = await load();
      if (after.disabled || (next !== null && !after.enabled))
        throw new Error();
      for (const { key, value } of changes) {
        const field = key as keyof typeof target;
        if (value && after.effective[field] !== value) throw new Error();
        if (
          !value &&
          (field === "default_permissions" ||
            field === "approvals_reviewer" ||
            field === "service_tier") &&
          after.local[field]
        )
          throw new Error();
      }
    });
    return { saved: true };
  });
}
