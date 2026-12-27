import { useEffect, useState } from "react";
import { Thumbnail, type Extras } from "./attachments";
import { UserMessageActions } from "./code";
import { useLocale } from "./i18n";
import type { Turn } from "./timeline";

export type SentDraft = {
  value: string;
  source?: string;
  extras: Extras;
  preserveDraft?: boolean;
};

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
  const [entries, setEntries] = useState<Echo[]>([]);
  function begin(op: Echo["op"], draft: SentDraft, chat = false) {
    const clientId = crypto.randomUUID();
    setEntries((old) => [...old, { owner, clientId, op, draft, chat }]);
    return clientId;
  }
  function settle(clientId: string, target?: string) {
    setEntries((old) =>
      target
        ? old.map((row) =>
            row.clientId === clientId
              ? { ...row, owner: target, accepted: true }
              : row,
          )
        : old.filter((row) => row.clientId !== clientId),
    );
  }

  // Match by request identity, not user text: identical submissions are valid.
  const obsolete = entries.filter((row) => {
    if (row.owner !== owner) return row.accepted;
    const matches = (item: Turn["items"][number]) =>
      item.type === "userMessage" && item.clientId === row.clientId;
    return (
      displayed?.items.some(matches) ||
      turns?.some((t) => t.id !== displayed?.turnId && t.items.some(matches)) ||
      queue.some((q) => q.clientId === row.clientId)
    );
  });
  useEffect(() => {
    if (obsolete.length)
      setEntries((old) => old.filter((entry) => !obsolete.includes(entry)));
  }, [obsolete]);
  const visible = entries.filter(
    (entry) => entry.owner === owner && !obsolete.includes(entry),
  );
  return {
    begin,
    settle,
    messages: visible.filter(
      (row) =>
        row.op !== "enqueue" && (row.op !== "implementPlan" || row.accepted),
    ),
    plan: visible.find((row) => row.op === "implementPlan" && !row.accepted),
    queued: visible.filter((row) => row.op === "enqueue"),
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
