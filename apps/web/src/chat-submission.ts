import { normalizeIssue, type AppIssue } from "./issue.ts";
import { ReceiptUnknown, lookupReceipt, writeAction } from "./api.ts";
import type { Extras, encodeFiles } from "./attachments";
import { SubmissionStore } from "./submission/store.ts";
import type { Submission } from "./submission/types.ts";

export type SentDraft = {
  value: string;
  source?: string;
  extras: Extras;
  preserveDraft?: boolean;
};

type ChatKind = "send" | "steer" | "enqueue";
type Payload = { draft: SentDraft; chat: boolean };
type Row = Submission<Payload>;
type Result = {
  threadId?: string;
  failure?: string; issue?: AppIssue;
  retry?: string;
  rejected?: boolean;
};

export class ChatSubmissionController {
  readonly store = new SubmissionStore<Payload>();
  private encode: typeof encodeFiles;
  private write: typeof writeAction;
  private lookup: typeof lookupReceipt;

  constructor(
    encode: typeof encodeFiles,
    write = writeAction,
    lookup = lookupReceipt,
  ) {
    this.encode = encode;
    this.write = write;
    this.lookup = lookup;
  }

  begin(owner: string, op: ChatKind, sent: SentDraft, chat = false) {
    const draft = {
      ...sent,
      extras: { ...sent.extras, files: sent.extras.files?.slice() },
    };
    const row = this.store.create(owner, op, { draft, chat });
    return this.store.advance(row, { phase: "preparing" })!;
  }

  async submit(
    row: Row,
    body: Record<string, unknown>,
    current: () => boolean,
    checking?: () => void,
  ) {
    const { draft } = row.payload;
    let active = row;
    try {
      const files = await this.encode(draft.extras.files);
      if (this.store.get(row.clientId) !== row || row.phase !== "preparing")
        return;
      if (!current()) {
        this.store.remove(this.store.advance(row, { phase: "cancelled" })!);
        return;
      }
      active = this.store.advance(row, { phase: "submitting" })!;
      const out = await this.write(
        {
          ...body,
          op: row.kind,
          text: draft.value,
          files,
          skill: draft.extras.skill?.id,
        },
        row.clientId,
        checking,
      );
      if (!this.store.get(row.clientId)) return;
      return this.finish(active, out);
    } catch (error) {
      if (!this.store.get(row.clientId)) return;
      // Live CLI events may already have confirmed this exact request.
      if (this.confirmed(active)) return { threadId: row.owner };
      const next = this.store.advance(active, {
        phase:
          error instanceof ReceiptUnknown
            ? "uncertain"
            : active.phase === "preparing"
              ? "failed"
              : "rejected",
        error: normalizeIssue(error)?.code ?? "operation.internal",
      });
      if (next && next.phase !== "uncertain") this.store.remove(next);
      throw error;
    }
  }

  private confirmed(row: Row) {
    const actual = this.store.get(row.clientId);
    if (actual?.phase !== "reconciled") return false;
    this.store.remove(actual);
    return true;
  }

  private finish(row: Row, out: Result): Result {
    if (this.confirmed(row)) return { threadId: out.threadId ?? row.owner };
    if (out.issue || out.failure || out.retry) {
      const next = this.store.advance(row, {
        phase: out.rejected || out.retry ? "rejected" : "uncertain",
        error: out.failure || "首轮未发送",
      });
      if (next && next.phase !== "uncertain") this.store.remove(next);
    } else {
      this.store.advance(row, { phase: "accepted", targetId: out.threadId });
    }
    return out;
  }

  async check(key: string) {
    const row = this.store.get(key);
    if (row?.phase !== "uncertain") throw new ReceiptUnknown(key);
    const out = await this.lookup(key);
    if (this.store.get(key) !== row) return;
    return this.finish(row, out);
  }

  // Explicit user acknowledgement after inspecting native history.
  acknowledge(key: string) {
    const row = this.store.get(key);
    if (row?.phase === "uncertain") {
      this.store.remove(this.store.advance(row, { phase: "reconciled" })!);
    }
  }
}
