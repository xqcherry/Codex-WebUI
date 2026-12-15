export type WarningKind =
  "config" | "runtime" | "deprecation" | "guardian" | "mcp";
export type DiagnosticWarning = {
  id: string;
  kind: WarningKind;
  summary: string;
  details?: string;
  scope: "global" | "project" | "thread";
  file?: string;
  line?: number;
  count: number;
  generation: number;
  lastSeen: number;
};
export type WarningView = {
  rows: DiagnosticWarning[];
  scopeUnavailable: boolean;
  truncated: boolean;
};
