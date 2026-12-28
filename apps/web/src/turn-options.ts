import type { ServiceTier } from "./models";
import type { PermissionPreset } from "../../../packages/protocol/src/permission-preset.mts";

export type Permission =
  | { kind: "inherit" }
  | { kind: "ask" }
  | { kind: "auto" }
  | { kind: "readOnly" }
  | (PendingPermission & { confirmed: true });
export type TurnOptions = {
  mode: "default" | "plan";
  readOnly: boolean;
  permission?: Permission;
  serviceTier?: ServiceTier | "inherit";
};
export const initialOptions: TurnOptions = { mode: "default", readOnly: false };
export const isReadOnlySelection = (options: TurnOptions) =>
  options.readOnly ||
  options.permission?.kind === "readOnly" ||
  (options.permission?.kind === "command" &&
    options.permission.settings.profile === ":read-only");

export type ActiveTurn = {
  mode?: string;
  model?: string;
  effort?: string;
  sandbox: string;
  policy: string;
  profile?: string;
  reviewer?: string;
};
export function sandboxLabel(sandbox: string) {
  return sandbox === "dangerFullAccess"
    ? "完全访问"
    : sandbox === "readOnly"
      ? "只读沙箱"
      : "工作区沙箱";
}

export type PermissionSelection = Pick<TurnOptions, "permission" | "readOnly">;
export type PendingPermission =
  | { kind: "full" }
  | { kind: "profile"; id: string }
  | { kind: "command"; settings: PermissionPreset };

export function planMode(mode: TurnOptions["mode"], prompt: string) {
  return prompt || mode === "default" ? "plan" : "default";
}

export const builtinProfiles = {
  readOnly: ":read-only",
  ask: ":workspace",
  auto: ":workspace",
  full: ":danger-full-access",
} as const;
