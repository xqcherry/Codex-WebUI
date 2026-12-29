import { useLayoutEffect, useMemo, useState } from "react";
import { Thumbnail, encodeFiles } from "./attachments";
import { ChatSubmissionController, type SentDraft } from "./chat-submission";
import { PlanSubmissionController } from "./plan-submission";
import { useSubmissions } from "./submission/hooks";
import { UserMessageActions } from "./code";
import { useLocale } from "./i18n";
import type { Turn } from "./timeline";

type Echo = {
  owner: string;
  clientId: string;
  op: "send" | "steer" | "enqueue" | "implementPlan";
  draft: SentDraft;
  chat: boolean;
  accepted?: boolean;
};
export type QueueEntry = { id: string; preview: string; clientId?: string };

// Display only. Never feed local rows to history, turn controls or resubmission.
// CLI items can arrive before the HTTP receipt, or long after it (steering).
export function useOutgoing(
  owner: string,
  turns: Turn[] | undefined,
  displayed: { turnId: string; items: Turn["items"] } | undefined,
  queue: QueueEntry[],
) {
  const [controller] = useState(
    () => new ChatSubmissionController(encodeFiles),
  );
  const [plans] = useState(() => new PlanSubmissionController());
  useLayoutEffect(
    () => () => {
      controller.store.clear();
      plans.store.clear();
    },
    [controller, plans],
  );
  const planRows = useSubmissions(plans.store, owner);
  const { t: tr } = useLocale();
  const rows = useSubmissions(controller.store, owner);
  const { matches, messages, queued } = useMemo(() => {
    const visible: Echo[] = [];
    const matches = new Set<string>();
    const acceptedPlans = planRows
      .filter((row) => row.phase === "accepted")
      .map((row) => ({
        ...row,
        payload: {
          draft: { value: tr("在新会话实施计划"), extras: {} },
          chat: false,
        },
      }));
    for (const row of [...rows, ...acceptedPlans]) {
      if (row.kind === "side" || row.phase === "reconciled") continue;
      const match = (item: Turn["items"][number]) =>
        item.type === "userMessage" && item.clientId === row.clientId;
      if (
        displayed?.items.some(match) ||
        turns?.some((t) => t.id !== displayed?.turnId && t.items.some(match)) ||
        queue.some((q) => q.clientId === row.clientId)
      ) {
        matches.add(row.clientId);
      } else if (row.phase !== "uncertain") {
        visible.push({
          owner,
          op: row.kind,
          clientId: row.clientId,
          ...row.payload,
          accepted: row.phase === "accepted",
        });
      }
    }
    return {
      matches,
      messages: visible.filter((row) => row.op !== "enqueue"),
      queued: visible.filter((row) => row.op === "enqueue"),
    };
  }, [owner, rows, planRows, tr, displayed, turns, queue]);
  useLayoutEffect(() => {
    if (matches.size) {
      controller.store.reconcile(owner, matches);
      plans.store.reconcile(owner, matches);
    }
  }, [controller, plans, owner, matches]);
  return {
    controller,
    plans,
    matches,
    operation: planRows.find((row) => row.phase !== "accepted"),
    messages,
    queued,
  };
}

export function OutgoingMessage({ row }: { row: Echo }) {
  const { t: tr } = useLocale();
  const { extras, value } = row.draft;
  return (
    <div className="outgoing" aria-busy={!row.accepted}>
      <div className={row.chat ? "user chat-user" : "user"}>
        <span>{value}</span>
        {extras.files?.map((file, index) => (
          <span key={index} className="outgoing-file">
            <Thumbnail file={file} />
            {file.name}
          </span>
        ))}
        {extras.skill && <span>{extras.skill.name}</span>}
        {!row.accepted && row.op !== "send" && (
          <small className="outgoing-label">{tr("发送中…")}</small>
        )}
      </div>
      <UserMessageActions text={value} />
    </div>
  );
}
