import { z } from "zod";
import { Problem, type connectNative } from "./native.mts";
import {
  formatPermissionPreset,
  permissionPreset,
  reviewerId,
  nativeApproval,
} from "../../packages/protocol/src/permission-preset.mts";

type NativeCall = Awaited<ReturnType<typeof connectNative>>["call"];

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
      description: z.string().nullable(),
    }),
  ),
  nextCursor: z.null(),
});

export async function permissionProfiles(call: NativeCall, cwd?: string) {
  const result = catalog.safeParse(
    await call("permissionProfile/list", { cwd }),
  );
  if (
    !result.success ||
    new Set(result.data.data.map((p) => p.id)).size !== result.data.data.length
  )
    throw new Problem("CLI 返回的权限配置列表不受支持");
  return result.data.data;
}

export async function nativePermission(
  call: NativeCall,
  cwd: string,
  choice: PermissionChoice,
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
      throw new Problem("CLI 默认配置为完全访问，请显式确认完全访问");
    const base = z
      .object({
        default_permissions: profileId.nullish(),
        sandbox_mode: z
          .enum(["read-only", "workspace-write", "danger-full-access"])
          .nullish(),
        approvals_reviewer: z
          .enum(["user", "auto_review", "guardian_subagent"])
          .nullish(),
      })
      .safeParse(config);
    if (!base.success) throw new Problem("CLI 未确认默认权限配置");
    const profile = base.data.default_permissions;
    return {
      ...(profile
        ? { permissions: profile }
        : { sandbox: base.data.sandbox_mode ?? "workspace-write" }),
      approvalsReviewer: base.data.approvals_reviewer ?? "user",
      // Keep the structured policy from the native config, including granular.
      approvalPolicy: config.approval_policy ?? "on-request",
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
  const profiles = await permissionProfiles(call, cwd);
  if (
    (choice.kind === "profile" && profile.startsWith(":")) ||
    !profiles.some((entry) => entry.id === profile && entry.allowed)
  )
    throw new Problem("当前项目不允许选择此权限配置");
  if (choice.kind === "command")
    return {
      permissions: profile,
      approvalPolicy: choice.settings.policy,
      approvalsReviewer: choice.settings.reviewer,
    };
  return {
    permissions: profile,
    ...(choice.kind !== "profile"
      ? { approvalPolicy: choice.kind === "full" ? "never" : "on-request" }
      : {}),
    approvalsReviewer: choice.kind === "auto" ? "auto_review" : "user",
  };
}

export async function capturePermissionPreset(
  call: NativeCall,
  cwd: string,
  choice: PermissionChoice,
) {
  const resolved = await nativePermission(call, cwd, choice);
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
      throw new Problem("当前沙箱设置未对应到原生权限配置");
  }
  if (!resolved.permissions || choice.kind === "inherit") {
    if (
      !(await permissionProfiles(call, cwd)).some(
        (entry) => entry.id === profile && entry.allowed,
      )
    )
      throw new Problem("当前项目不允许选择此权限配置");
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
  if (!command) throw new Problem("当前权限无法生成原生权限预设");
  return command;
}
