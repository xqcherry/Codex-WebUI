import { z } from "zod";
import { Problem, type connectNative } from "./native.mts";

type NativeCall = Awaited<ReturnType<typeof connectNative>>["call"];

export const permissionReviewers = ["user", "auto_review"] as const;
export const configuredReviewer = z.enum([
  ...permissionReviewers,
  "guardian_subagent",
]);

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
    choice.kind === "profile"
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
  return {
    permissions: profile,
    ...(choice.kind !== "profile"
      ? { approvalPolicy: choice.kind === "full" ? "never" : "on-request" }
      : {}),
    approvalsReviewer: choice.kind === "auto" ? "auto_review" : "user",
  };
}
