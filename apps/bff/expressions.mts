// Presentation is Web UI metadata, never a second copy of the conversation.
// Keep it out of preferences.json so an older installation can still read it.
import { z } from "zod";
import { store } from "./settings.mts";
import { Problem } from "./native.mts";

export const expressionMode = z.enum(["work", "chat"]);
const preferences = z.strictObject({
  enabled: z.boolean(),
  verbosity: z.enum(["adaptive", "concise", "detailed"]),
  visuals: z.boolean(),
  lastMode: expressionMode,
});
export const expressionPatch = preferences.partial().extend({
  threadId: z.string().uuid().optional(),
});
type Mode = z.infer<typeof expressionMode>;
export type ChatStyle = Pick<
  z.infer<typeof preferences>,
  "verbosity" | "visuals"
> & { version: 1 };
const thread = z.strictObject({
  mode: expressionMode,
  // Only chat turns have an entry. 1 = text, 2 = visuals (protocol v1).
  turns: z.record(
    z.string().min(1).max(256),
    z.union([z.literal(1), z.literal(2)]),
  ),
  clearContext: z.boolean().optional(),
});
const db = await store(
  "expressions",
  z.strictObject({
    preferences,
    threads: z.record(z.string().uuid(), thread),
  }),
  {
    preferences: {
      enabled: false,
      verbosity: "adaptive",
      visuals: true,
      lastMode: "chat",
    },
    threads: {},
  },
);

export function chatPreferences() {
  return { ...db.get().preferences, locked: db.locked };
}

export async function updateExpression({
  threadId,
  ...patch
}: z.infer<typeof expressionPatch>) {
  if (threadId && !patch.lastMode)
    throw new Problem("config.expressionRequired");
  await db.update((old) => {
    const prefs = { ...old.preferences, ...patch };
    if (patch.lastMode && !prefs.enabled)
      throw new Problem("config.chatDisabled");
    return {
      preferences: prefs,
      threads: threadId
        ? {
            ...old.threads,
            [threadId]: {
              turns: old.threads[threadId]?.turns ?? {},
              clearContext: old.threads[threadId]?.clearContext,
              mode: prefs.lastMode,
            },
          }
        : old.threads,
    };
  });
  return { preferences: chatPreferences(), threadId };
}

export function chatStyle(): ChatStyle {
  const { enabled, locked, verbosity, visuals } = chatPreferences();
  if (!enabled || locked) throw new Problem("config.chatDisabled");
  return { version: 1, verbosity, visuals };
}

export function needsContextReset(threadId: string) {
  return db.get().threads[threadId]?.clearContext === true;
}

// The started event can beat the RPC response, and completion can beat fsync.
// Join the same write on both paths and before serving a history page.
const writes = new Map<string, Promise<void>>();
export function rememberExpression(
  threadId: string,
  turnId: string,
  mode: Mode,
  chat?: ChatStyle,
) {
  const write = db.update((old) => {
    const entry = old.threads[threadId];
    const next = {
      mode: entry?.mode ?? mode,
      turns: chat
        ? {
            ...entry?.turns,
            [turnId]: chat.visuals ? (2 as const) : (1 as const),
          }
        : (entry?.turns ?? {}),
      clearContext: chat ? true : undefined,
    };
    return { ...old, threads: { ...old.threads, [threadId]: next } };
  });
  writes.set(threadId, write);
  const done = () => {
    if (writes.get(threadId) === write) writes.delete(threadId);
  };
  write.then(done, done);
  return write;
}

export async function expressionHistory(threadId: string) {
  await writes.get(threadId)?.catch(() => {});
  const row = db.get().threads[threadId];
  return {
    mode: row?.mode,
    style(turnId: string) {
      const view = row?.turns[turnId];
      return view === 1 || view === 2
        ? { version: 1, visuals: view === 2 }
        : undefined;
    },
  };
}
export async function forgetExpressions(ids: string[]) {
  if (!ids.some((id) => db.get().threads[id] || writes.has(id))) return;
  await db.update((old) => {
    const threads = { ...old.threads };
    for (const id of ids) delete threads[id];
    return { ...old, threads };
  });
}
