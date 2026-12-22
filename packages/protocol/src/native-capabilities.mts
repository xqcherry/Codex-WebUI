// Only the BFF negotiates these with the current app-server generation.
export const nativeCapabilities = [
  "configRead",
  "permissionProfiles",
  "permissionPolicy",
  "permissionDefaults",
  "memories",
  "memoryMode",
  "pluginCatalog",
  "marketplaceSources",
  "windowTitle",
  "statusLine",
  "syntaxTheme",
  "sessionPicker",
  "reasoningSummary",
  "nativePresets",
] as const;

export type NativeCapability = (typeof nativeCapabilities)[number];
export type CapabilityIssue = {
  kind: "missing" | "incompatible" | "runtime";
  // A method or field path from the contract, never CLI input or output.
  detail: string;
};
export type CapabilityIssues = Partial<
  Record<NativeCapability, CapabilityIssue>
>;
export type NativeCapabilityState = Record<NativeCapability, boolean> & {
  capabilityIssues: CapabilityIssues;
};

export const capabilityReasons: Record<CapabilityIssue["kind"], string> = {
  missing: "当前 CLI 缺少所需协议",
  incompatible: "CLI 协议结构不兼容",
  runtime: "CLI 探测失败，请重新加载 CLI",
};
