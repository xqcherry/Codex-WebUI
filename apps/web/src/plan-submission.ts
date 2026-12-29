import {normalizeIssue,actionError,type AppIssue} from "./issue.ts";
import { writeAction, lookupReceipt, ReceiptUnknown } from "./api.ts";
import { SubmissionStore } from "./submission/store.ts";
import type { Submission } from "./submission/types.ts";
import type { TurnOptions } from "./turn-options";

export type PlanSettings = {
  options: TurnOptions;
  model: string;
  effort: string;
};
type Implementation = {
  cwd: string;
  expected: string;
  title: string;
  settings: PlanSettings;
};
type Plan = Submission<Implementation>;

export class PlanSubmissionController {
  readonly store = new SubmissionStore<Implementation>();
  private write: typeof writeAction;
  private lookup: typeof lookupReceipt;
  private checking = new Set<string>();
  constructor(write = writeAction, lookup = lookupReceipt) {
    this.write = write;
    this.lookup = lookup;
  }
  async start(source: string, input: Implementation) {
    if (this.store.list(source).some((row) => row.phase !== "accepted")) return;
    const payload = structuredClone(input);
    payload.settings.options.mode = "default";
    const created = this.store.create(source, "implementPlan", payload);
    const preparing = this.store.advance(created, { phase: "preparing" })!;
    const row = this.store.advance(preparing, { phase: "submitting" })!;
    const {
      cwd,
      title,
      expected,
      settings: { model, effort, options },
    } = row.payload;
    try {
      const out = await this.write(
        {
          op: "implementPlan",
          cwd,
          readOnly: options.readOnly,
          permission: options.permission,
          serviceTier: options.serviceTier,
          model: model || undefined,
          effort: effort || undefined,
          approvedPlan: { threadId: source, expected, title },
        },
        row.clientId,
      );
      return this.finish(row, out);
    } catch (error) {
      if (this.store.get(row.clientId) === row) {
        const next = this.store.advance(row, {
          phase: error instanceof ReceiptUnknown ? "uncertain" : "rejected",
          error: normalizeIssue(error)?.code ?? "operation.internal",
        });
        if (next?.phase === "rejected") this.store.remove(next);
      }
      throw error;
    }
  }
  async check(row: Plan) {
    if (
      row.phase !== "uncertain" ||
      this.store.get(row.clientId) !== row ||
      this.checking.has(row.clientId)
    )
      return;
    this.checking.add(row.clientId);
    try {
      return this.finish(row, await this.lookup(row.clientId));
    } finally {
      this.checking.delete(row.clientId);
    }
  }
  private finish(
    row: Plan,
    out: {
      threadId?: string;
      unconfirmed?: boolean;
      failure?: string; issue?: AppIssue; warning?: AppIssue;
      warnings?: string[];
    },
  ) {
    if (this.store.get(row.clientId) !== row) return;
    if (out.unconfirmed || out.issue || out.failure || !out.threadId) {
      const message = out.failure || "计划实施回执待核对";
      if (out.unconfirmed || (!out.issue && !out.failure)) {
        this.store.advance(row, {
          phase: "uncertain",
          targetId: out.threadId,
          error: message,
        });
      } else {
        const failed = this.store.advance(row, {
          phase: "rejected",
          error: message,
        });
        if (failed) this.store.remove(failed);
      }
      throw actionError({ ...out, rejected: !out.unconfirmed && !!out.failure });
    }
    const accepted = this.store.advance(row, {
      phase: "accepted",
      targetId: out.threadId,
    });
    if (accepted)
      return {
        threadId: out.threadId,
        settings: row.payload.settings,
        cwd: row.payload.cwd,
        warnings: out.warnings, warning: out.warning,
      };
  }
}
