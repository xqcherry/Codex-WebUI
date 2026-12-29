import type { PlanRole } from "../../plan-role";
export type Thread = {
  id: string;
  cwd: string;
  preview: string;
  planRole?: PlanRole;
  name: string;
  archived: boolean;
  updatedAt: string;
};

export type FetchState = "loading" | "ready" | "error";
