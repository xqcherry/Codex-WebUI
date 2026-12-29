import { z } from "zod";
import { isDeepStrictEqual } from "node:util";
import {
  Problem,
  nativeResult,
  requireCapability,
  type connectNative,
} from "./native.mts";
import {
  formatPermissionPreset,
  permissionPreset,
  reviewerId,
  nativeApproval,
  type PermissionPreset,
} from "../../packages/protocol/src/permission-preset.mts";

type Native = Awaited<ReturnType<typeof connectNative>>;
type NativeCall = Native["call"];

export const permissionReviewers = ["user", "auto_review"] as const;
export const configuredReviewer = reviewerId;

const profileId = z.string().min(1).max(256);
export const permissionChoice = z.discriminatedUnion("kind", [
  z.strictObject({ kind: z.literal("inherit") }),
  z.strictObject({ kind: z.literal("ask") }),
  z.strictObject({ kind: z.literal("auto") }),
  z.strictObject({ kind: z.literal("readOnly") }),
  z.strictObject({ kind: z.literal("full"), confirmed: z.literal(true) }),
  z.strictObject({
    kind: z.literal("profile"),
    id: profileId,
    confirmed: z.literal(true),
  }),
  z.strictObject({
    kind: z.literal("command"),
    settings: permissionPreset,
    confirmed: z.literal(true),
  }),
]);
export type PermissionChoice = z.infer<typeof permissionChoice>;

const catalog = z.object({
  data: z.array(
    z.object({
      id: profileId,
      allowed: z.boolean(),
      description: z.string().nullish(),
    }),
  ),
  nextCursor: z.string().min(1).nullable(),
});

const constraints = z.object({
  requirements: z
    .object({
      defaultPermissions: profileId.nullish(),
      allowedPermissionProfiles: z.record(z.string(), z.boolean()).nullish(),
      allowedApprovalsReviewers: z.array(z.string()).nullish(),
      allowedApprovalPolicies: z.array(nativeApproval).nullish(),
      allowedSandboxModes: z.array(z.string()).nullish(),
    })
    .nullable(),
});
type Policy = z.infer<typeof constraints>["requirements"];

export async function permissionPolicy(native: Native) {
  const state = native.state();
  if (!state.permissionPolicy) {
    // Older protocols can still report per-profile eligibility. Never
    // silently disregard a policy that exists but has an unreadable shape.
    if (state.capabilityIssues?.permissionPolicy?.kind === "incompatible")
      requireCapability(native, "permissionPolicy");
    return null;
  }
  return nativeResult(
    "configRequirements/read",
    constraints,
    await native.call("configRequirements/read", null),
  ).requirements;
}

const modes = new Map([
  [":workspace", "workspace-write"],
  [":read-only", "read-only"],
  [":danger-full-access", "danger-full-access"],
]);
export async function permissionProfiles(
  call: NativeCall,
  cwd?: string,
  policy?: Policy,
) {
  const rows: z.infer<typeof catalog>["data"] = [];
  const seen = new Set<string>();
  let cursor: string | undefined;
  do {
    const page = nativeResult(
      "permissionProfile/list",
      catalog,
      await call("permissionProfile/list", { cwd, cursor }),
    );
    rows.push(...page.data);
    cursor = page.nextCursor ?? undefined;
    if (!cursor) break;
    if (seen.has(cursor) || seen.size >= 99)
      throw new Problem("runtime.permissionList");
    seen.add(cursor);
  } while (cursor);
  if (new Set(rows.map((p) => p.id)).size !== rows.length)
    throw new Problem("runtime.permissionList");
  return rows.map((p) => {
    const mode = modes.get(p.id);
    return {
      ...p,
      allowed:
        p.allowed &&
        policy?.allowedPermissionProfiles?.[p.id] !== false &&
        (!mode ||
          !policy?.allowedSandboxModes ||
          policy.allowedSandboxModes.includes(mode)),
    };
  });
}

function permits(policy: Policy, reviewer: string, approval?: unknown) {
  return (
    (!policy?.allowedApprovalsReviewers ||
      policy.allowedApprovalsReviewers.includes(reviewer)) &&
    (approval === undefined ||
      !policy?.allowedApprovalPolicies ||
      policy.allowedApprovalPolicies.some((v) =>
        isDeepStrictEqual(v, approval),
      ))
  );
}

export async function permissionOptions(
  native: Native,
  cwd: string,
  preset?: PermissionPreset,
) {
  const generation = requireCapability(native, "permissionProfiles");
  const policy = await permissionPolicy(native);
  const profiles = await permissionProfiles(native.call, cwd, policy);
  if (generation !== native.state().generation)
    throw new Problem("runtime.generationChanged");
  return {
    profiles,
    choices: {
      inherit: native.state().configRead,
      command: !preset || permits(policy, preset.reviewer, preset.policy),
      ask: permits(policy, "user", "on-request"),
      auto: permits(policy, "auto_review", "on-request"),
      readOnly: permits(policy, "user", "on-request"),
      full: permits(policy, "user", "never"),
      profile: permits(policy, "user"),
    },
  };
}

export async function nativePermission(
  call: NativeCall,
  cwd: string,
  choice: PermissionChoice,
  policy: Policy = null,
): Promise<{
  permissions?: string;
  sandbox?: "read-only" | "workspace-write" | "danger-full-access";
  approvalPolicy?: unknown;
  approvalsReviewer: "user" | "auto_review" | "guardian_subagent";
}> {
  if (choice.kind === "inherit") {
    const { config } = await call("config/read", { cwd, includeLayers: false });
    if (
      config?.default_permissions === ":danger-full-access" ||
      config?.sandbox_mode === "danger-full-access"
    )
      throw new Problem("config.fullAccessConfirmation");
    const base = z
      .object({
        default_permissions: profileId.nullish(),
        sandbox_mode: z
          .enum(["read-only", "workspace-write", "danger-full-access"])
          .nullish(),
        approvals_reviewer: z
          .enum(["user", "auto_review", "guardian_subagent"])
          .nullish(),
        approval_policy: nativeApproval.nullish(),
      })
      .safeParse(config);
    if (!base.success) throw new Problem("runtime.defaultPermission");
    const profile = base.data.default_permissions;
    const reviewer = base.data.approvals_reviewer ?? "user";
    const approval = config.approval_policy ?? "on-request";
    if (
      !permits(policy, reviewer, approval) ||
      (!profile &&
        policy?.allowedSandboxModes &&
        !policy.allowedSandboxModes.includes(
          base.data.sandbox_mode ?? "workspace-write",
        )) ||
      (profile &&
        !(await permissionProfiles(call, cwd, policy)).some(
          (p) => p.id === profile && p.allowed,
        ))
    )
      throw new Problem("config.permissionDenied");
    return {
      ...(profile
        ? { permissions: profile }
        : { sandbox: base.data.sandbox_mode ?? "workspace-write" }),
      approvalsReviewer: reviewer,
      // Keep the structured policy from the native config, including granular.
      approvalPolicy: approval,
    };
  }
  const profile =
    choice.kind === "command"
      ? choice.settings.profile
      : choice.kind === "profile"
        ? choice.id
        : choice.kind === "full"
          ? ":danger-full-access"
          : choice.kind === "readOnly"
            ? ":read-only"
            : ":workspace";
  const profiles = await permissionProfiles(call, cwd, policy);
  const command = choice.kind === "command" ? choice.settings : undefined;
  const approvalsReviewer =
    command?.reviewer ?? (choice.kind === "auto" ? "auto_review" : "user");
  const approvalPolicy =
    command?.policy ??
    (choice.kind === "profile"
      ? undefined
      : choice.kind === "full"
        ? "never"
        : "on-request");
  if (
    (choice.kind === "profile" && profile.startsWith(":")) ||
    !permits(policy, approvalsReviewer, approvalPolicy) ||
    !profiles.some((entry) => entry.id === profile && entry.allowed)
  )
    throw new Problem("config.permissionDenied");
  return {
    permissions: profile,
    ...(approvalPolicy !== undefined ? { approvalPolicy } : {}),
    approvalsReviewer,
  };
}

export async function capturePermissionPreset(
  call: NativeCall,
  cwd: string,
  choice: PermissionChoice,
  constraints: Policy = null,
) {
  const resolved = await nativePermission(call, cwd, choice, constraints);
  const profile =
    resolved.permissions ??
    (resolved.sandbox === "read-only" ? ":read-only" : ":workspace");
  // A legacy sandbox can include extra writable roots or network settings
  // that no built-in profile reproduces. Do not label that a portable preset.
  if (!resolved.permissions) {
    const { config } = await call("config/read", { cwd, includeLayers: false });
    if (
      resolved.sandbox === "workspace-write" &&
      config?.sandbox_workspace_write
    )
      throw new Problem("config.permissionUnmatched");
  }
  if (!resolved.permissions) {
    if (
      !(await permissionProfiles(call, cwd, constraints)).some(
        (entry) => entry.id === profile && entry.allowed,
      )
    )
      throw new Problem("config.permissionDenied");
  }
  const policy = nativeApproval.safeParse(
    resolved.approvalPolicy ??
      (await call("config/read", { cwd, includeLayers: false })).config
        ?.approval_policy,
  );
  const command =
    policy.success &&
    formatPermissionPreset({
      profile,
      policy: policy.data,
      reviewer: resolved.approvalsReviewer,
    });
  if (!command) throw new Problem("config.presetUnsupported");
  return command;
}
