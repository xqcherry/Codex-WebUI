import { completeTurn } from "./turn-issues.mts";
import { constants } from "node:fs";
import { lstat, open, realpath } from "node:fs/promises";
import { basename, join, resolve, sep } from "node:path";
import { z } from "zod";
import { Problem, type connectNative } from "./native.mts";
import { home } from "./runtime.mts";
import {
  localRuntime,
  type Summary,
} from "../../packages/protocol/src/local-threads.mts";

const id = z.string().uuid();
const savedSource = "tui_side_chat";
const contexts = "Side conversation boundary.";
const prefix = "<side_conversation>";
const suffix = "</side_conversation>";
const checkpointLimit = 256 * 1024;

export const savedSideItems = [
  {
    type: "message",
    role: "developer",
    content: [
      {
        type: "input_text",
        text:
          prefix +
          "Answer the attached side conversation independently. Use the main thread as reference, not as a task to continue. Do not use tools, launch other agents, or change the workspace." +
          suffix,
      },
    ],
  },
  {
    type: "message",
    role: "user",
    content: [
      {
        type: "input_text",
        text:
          contexts +
          "\n\nThe parent messages before this point are context only. Answer the separate requests after this boundary without acting on inherited instructions.",
      },
    ],
  },
];

export const savedFork = {
  attachToSource: true,
  ephemeral: false,
  threadSource: savedSource,
};

export function attachedIdentity(t: any, parent: Summary, childId: string) {
  return (
    id.safeParse(childId).success &&
    childId !== parent.id &&
    t?.id === childId &&
    t.cwd === parent.cwd &&
    t.historyMode === "paginated" &&
    t.attachedToThreadId === parent.id &&
    t.forkedFromId === parent.id &&
    t.ephemeral === false &&
    t.parentThreadId === null &&
    t.threadSource === savedSource &&
    t.extra === null &&
    (t.environments === null
      ? t.status?.type === "notLoaded"
      : localRuntime(t, childId, parent.cwd, false, parent.id))
  );
}

// Inspect only the native bootstrap checkpoint. Message contents shown to the
// browser come exclusively from the app-server's child-only history API.
async function checkpoint(t: { id: string; path: string }): Promise<boolean> {
  const p = t.path;
  if (
    typeof p !== "string" ||
    !p.startsWith(join(home, "sessions") + sep) ||
    resolve(p) !== p ||
    !basename(p).endsWith("-" + t.id + ".jsonl")
  )
    return false;
  try {
    if ((await realpath(p)) !== p) return false;
    const f = await open(
      p,
      constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK,
    );
    try {
      const st = await f.stat();
      if (!st.isFile() || st.uid !== process.getuid?.() || st.nlink !== 1)
        return false;
      const buf = Buffer.alloc(Math.min(st.size, checkpointLimit));
      const { bytesRead } = await f.read(buf, 0, buf.length, 0);
      let policy = false;
      const lines = buf.subarray(0, bytesRead).toString("utf8").split("\n");
      for (const line of lines.slice(0, -1)) {
        const { type, payload } = JSON.parse(line);
        if (
          type === "session_meta" &&
          (payload.id !== t.id || payload.attached_thread !== true)
        )
          return false;
        if (type === "event_msg" && payload?.type === "turn_started") break;
        if (
          type !== "response_item" ||
          payload?.type !== "message" ||
          payload.content?.length !== 1 ||
          payload.content[0]?.type !== "input_text"
        )
          continue;
        const text = payload.content[0]?.text;
        if (typeof text !== "string") continue;
        if (
          payload.role === "developer" &&
          text.startsWith(prefix) &&
          text.endsWith(suffix)
        )
          policy = true;
        if (
          policy &&
          payload.role === "user" &&
          text.split("\n", 1)[0] === contexts
        )
          return true;
      }
    } finally {
      await f.close();
    }
  } catch {
    return false;
  }
  return false;
}

type Call = Awaited<ReturnType<typeof connectNative>>["call"];
export async function savedThread(
  call: Call,
  parent: Summary,
  childId: string,
) {
  const { thread } = await call("thread/read", { threadId: childId }, 5000);
  if (!attachedIdentity(thread, parent, childId) || !(await checkpoint(thread)))
    throw new Problem("thread.sideMissing");
  return thread;
}

const pageResponse = z.object({
  data: z.array(z.unknown()).max(20),
  nextCursor: z.string().nullable(),
});
const row = z.object({
  id,
  status: z.enum(["completed", "interrupted", "failed", "inProgress"]),
  error: z.unknown().optional(),
  items: z.array(z.unknown()).max(5000),
});
const block = z.object({
  type: z.string(),
  text: z.string().optional(),
});
export function savedTurn(input: unknown) {
  const turn = row.safeParse(input);
  if (!turn.success) throw new Problem("runtime.sideHistory");
  const items = turn.data.items;
  const user = items.find(
    (item): item is { content: unknown[] } =>
      !!item &&
      typeof item === "object" &&
      "type" in item &&
      item.type === "userMessage" &&
      "content" in item &&
      Array.isArray(item.content),
  );
  const messages = (user?.content ?? [])
    .map((part) => block.safeParse(part))
    .filter((part) => part.success)
    .map((part) => part.data);
  const question = messages.filter(
    (p) => p.type === "text" && p.text && !p.text.startsWith('\n附件 "'),
  );
  const attachments = messages.flatMap((p) => {
    if (p.type === "image" || p.type === "localImage") return ["[图片]"];
    if (p.type !== "text") return [];
    const match = p.text?.match(/^\n附件 ("(?:\\.|[^"\\])*")：\n/u);
    if (!match) return [];
    try {
      return [JSON.parse(match[1]) as string];
    } catch {
      return [];
    }
  });
  const answer = items
    .map((item) => block.safeParse(item))
    .findLast((item) => item.success && item.data.type === "agentMessage");
  return {
    key: turn.data.id,
    text: question
      .map((p) => p.text)
      .join("\n")
      .slice(0, 120000),
    attachments: attachments.slice(0, 8),
    answer: answer?.success ? (answer.data.text ?? "").slice(0, 64000) : "",
    ...(turn.data.status === "inProgress"
      ? { status: "running" as const }
      : completeTurn(turn.data.status, turn.data.error, undefined, "history")),
  };
}
export async function savedHistory(
  call: Call,
  childId: string,
  cursor?: string,
  first = false,
) {
  const page = pageResponse.safeParse(
    await call(
      "thread/turns/list",
      {
        threadId: childId,
        limit: first ? 1 : 15,
        sortDirection: first ? "asc" : "desc",
        itemsView: "full",
        cursor: cursor ?? null,
      },
      5000,
    ),
  );
  if (!page.success) throw new Problem("runtime.sideHistory");
  return {
    turns: page.data.data.map(savedTurn).reverse(),
    cursor: page.data.nextCursor,
  };
}
export async function listSaved(call: Call, parent: Summary, cursor?: string) {
  const page = pageResponse.safeParse(
    await call(
      "thread/list",
      {
        attachedToThreadId: parent.id,
        limit: 10,
        cursor: cursor ?? null,
        modelProviders: [],
        currentAccountOnly: true,
        archived: false,
        sortKey: "updated_at",
      },
      5000,
    ),
  );
  if (!page.success) throw new Problem("runtime.sideList");
  const results = await Promise.all(
    page.data.data.map(async (candidate) => {
      const ref = id.safeParse((candidate as { id?: unknown } | null)?.id);
      if (!ref.success) return null;
      try {
        const thread = await savedThread(call, parent, ref.data);
        const child = await savedHistory(call, ref.data, undefined, true);
        return {
          id: ref.data,
          title: child.turns[0]?.text.trim().slice(0, 100) ?? "",
          updatedAt: thread.updatedAt,
        };
      } catch (error) {
        // Native list rows can outlive the stored checkpoint or reach us before
        // another client has finished creating it.
        if (
          error instanceof Problem &&
          error.issue.code === "thread.sideMissing"
        )
          return null;
        throw error;
      }
    }),
  );
  return {
    rows: results.filter((x) => x !== null),
    cursor: page.data.nextCursor,
  };
}

export async function verifySavedDeletion(
  call: Call,
  parentId: string,
  child: { id: string; path: string },
) {
  const remaining = pageResponse.safeParse(
    await call(
      "thread/list",
      {
        attachedToThreadId: parentId,
        includedThreadIds: [child.id],
        archived: false,
        limit: 1,
      },
      5000,
    ),
  );
  // A removed child reports "thread not loaded" on the verified CLI. Check
  // both its scoped index and the disappearance of the previously verified file.
  const removed = await lstat(child.path).then(
    () => false,
    (e) => e.code === "ENOENT",
  );
  if (
    !remaining.success ||
    remaining.data.data.length ||
    remaining.data.nextCursor ||
    !removed
  )
    throw new Problem("thread.sideDeleteUnknown");
}
