import { lstat, realpath } from "node:fs/promises";
import { basename, join, resolve, sep } from "node:path";
import { z } from "zod";
import {
  localRuntime,
  type Summary,
} from "../../packages/protocol/src/local-threads.mts";
import { Problem, type connectNative } from "./native.mts";
import { authorized } from "./projects.mts";
import { hash, home, secret } from "./runtime.mts";

const id = z.string().uuid();
const expected = z.string().regex(/^[a-f0-9]{64}$/);
export const threadDeleteRequest = z.discriminatedUnion("op", [
  z.strictObject({ op: z.literal("preview"), threadId: id }),
  z.strictObject({ op: z.literal("apply"), threadId: id, expected }),
]);
type Native = Awaited<ReturnType<typeof connectNative>>;
type Visible = (id: string) => Promise<Summary>;
const allKinds = [
  "cli",
  "vscode",
  "exec",
  "appServer",
  "subAgent",
  "subAgentReview",
  "subAgentCompact",
  "subAgentThreadSpawn",
  "subAgentOther",
  "unknown",
];
const listing = z.object({
  data: z.array(z.object({ id, originator: z.unknown() })).max(100),
  nextCursor: z.string().nullable(),
});
const stored = z.object({
  id,
  path: z.string(),
  cwd: z.string(),
  ephemeral: z.literal(false),
  extra: z.null(),
  parentThreadId: id.nullable(),
  attachedToThreadId: id.nullable(),
  forkedFromId: id.nullable(),
  threadSource: z.string().nullable(),
  source: z.unknown(),
  environments: z.unknown(),
  status: z.object({ type: z.enum(["notLoaded", "idle"]) }),
  updatedAt: z.number(),
  name: z.string().nullish(),
  preview: z.string(),
});
const spawn = z.object({
  subAgent: z.object({ thread_spawn: z.object({ parent_thread_id: id }) }),
});
const forkRef = z.object({ id, forkedFromId: id.nullable() });
const salt = secret();
const stale = () => new Problem("thread.deleteChanged");
const unsafe = () => new Problem("thread.relationshipUnknown");
const uncertain = () => new Problem("thread.deleteUnknown");
type Scope = "root" | "side" | "child";
type Group = Record<string, unknown>;
const missing = (e: unknown) => (e as NodeJS.ErrnoException)?.code === "ENOENT";

async function eachList(
  native: Native,
  filters: Group,
  max: number,
  run: (rows: z.infer<typeof listing>["data"]) => Promise<void>,
) {
  let count = 0;
  for (const archived of [false, true]) {
    let cursor: string | null = null;
    const seen = new Set<string>();
    do {
      const page = listing.safeParse(
        await native.call("thread/list", {
          sourceKinds: allKinds,
          modelProviders: [],
          currentAccountOnly: false,
          ...filters,
          archived,
          limit: 50,
          cursor,
        }),
      );
      if (!page.success || (count += page.data.data.length) > max)
        throw unsafe();
      await run(page.data.data);
      cursor = page.data.nextCursor;
      if (cursor !== null && (seen.has(cursor) || seen.size >= 160))
        throw unsafe();
      if (cursor !== null) seen.add(cursor);
    } while (cursor !== null);
  }
}

async function readMember(
  native: Native,
  threadId: string,
  cwd: string,
  scope: Scope,
) {
  const { thread } = await native.call("thread/read", {
    threadId,
    includeTurns: false,
  });
  if (thread?.status?.type === "active") throw new Problem("thread.deleteBusy");
  const parsed = stored.safeParse(thread);
  if (!parsed.success) throw unsafe();
  const t = parsed.data;
  if (
    t.id !== threadId ||
    t.cwd !== cwd ||
    (scope === "child"
      ? !t.parentThreadId || t.attachedToThreadId !== null
      : t.parentThreadId !== null ||
        (scope === "root" && t.attachedToThreadId !== null)) ||
    (t.environments === null
      ? t.status.type !== "notLoaded"
      : !localRuntime(
          { ...t, parentThreadId: null },
          t.id,
          cwd,
          false,
          t.attachedToThreadId,
        ))
  )
    throw unsafe();
  const archived = t.path.startsWith(join(home, "archived_sessions") + sep);
  const folder = join(home, archived ? "archived_sessions" : "sessions") + sep;
  if (
    !t.path.startsWith(folder) ||
    resolve(t.path) !== t.path ||
    !basename(t.path).endsWith("-" + t.id + ".jsonl") ||
    (await realpath(t.path)) !== t.path
  )
    throw unsafe();
  const st = await lstat(t.path, { bigint: true });
  if (!st.isFile() || st.uid !== BigInt(process.getuid!()) || st.nlink !== 1n)
    throw unsafe();
  return {
    ...t,
    archived,
    scope,
    fingerprint: [st.dev, st.ino, st.size, st.mtimeNs, st.ctimeNs].map(String),
  };
}

async function checkForks(native: Native, affected: Set<string>) {
  // A normal fork is independent of the native spawn tree, but the WebUI
  // still validates its ancestry. Do not leave such a fork inaccessible.
  await eachList(
    native,
    { sourceKinds: ["cli", "vscode"] },
    6000,
    async (rows) => {
      const candidates = rows.filter(
        ({ id, originator }) =>
          !affected.has(id) &&
          (originator == null ||
            originator === "codex-tui" ||
            originator === "codex_webui_local"),
      );
      for (let start = 0; start < candidates.length; start += 12) {
        const children = await Promise.all(
          candidates.slice(start, start + 12).map(async ({ id }) => {
            const { thread } = await native.call("thread/read", {
              threadId: id,
              includeTurns: false,
            });
            if (thread === null) return null;
            const parsed = forkRef.safeParse(thread);
            if (!parsed.success || parsed.data.id !== id) throw unsafe();
            return parsed.data.forkedFromId;
          }),
        );
        if (children.some((id) => id !== null && affected.has(id)))
          throw new Problem("thread.hasBranches");
      }
    },
  );
}

async function planDelete(native: Native, visible: Visible, threadId: string) {
  const owner = await visible(threadId);
  const cwd = await authorized(owner.cwd);
  const members = new Map<string, Awaited<ReturnType<typeof readMember>>>();
  const root = await readMember(native, threadId, cwd, "root");
  members.set(threadId, root);
  const sideIds: string[] = [];
  await eachList(native, { attachedToThreadId: threadId }, 64, async (rows) => {
    for (const { id } of rows) {
      if (members.has(id)) throw unsafe();
      const side = await readMember(native, id, cwd, "side");
      if (
        side.attachedToThreadId !== threadId ||
        side.forkedFromId !== threadId ||
        side.threadSource !== "tui_side_chat"
      )
        throw unsafe();
      sideIds.push(id);
      members.set(id, side);
    }
  });
  for (const parent of [threadId, ...sideIds]) {
    const affected = new Set([parent]);
    const children: Awaited<ReturnType<typeof readMember>>[] = [];
    await eachList(native, { ancestorThreadId: parent }, 128, async (rows) => {
      for (const { id } of rows) {
        if (members.has(id) || members.size >= 192) throw unsafe();
        const child = await readMember(native, id, cwd, "child");
        if (
          spawn.safeParse(child.source).data?.subAgent.thread_spawn
            .parent_thread_id !== child.parentThreadId
        )
          throw unsafe();
        affected.add(id);
        members.set(id, child);
        children.push(child);
      }
    });
    for (const child of children) {
      const ancestors = new Set([child.id]);
      let ancestor = child.parentThreadId;
      while (ancestor !== parent) {
        if (!ancestor || ancestors.has(ancestor) || !affected.has(ancestor))
          throw unsafe();
        ancestors.add(ancestor);
        ancestor = members.get(ancestor)?.parentThreadId ?? null;
      }
    }
  }
  await checkForks(native, new Set(members.keys()));
  // Native deletion accepts only saved side chats attached directly to the
  // selected root. Never infer permission to include another attachment.
  const ordered = [...members.values()].sort((a, b) =>
    a.id.localeCompare(b.id),
  );
  return { root, members: ordered, sideIds: sideIds.sort() };
}

async function verifyRemoved(
  native: Native,
  plan: Awaited<ReturnType<typeof planDelete>>,
) {
  for (const row of plan.members) {
    const absent = await lstat(row.path).then(() => false, missing);
    if (!absent) throw uncertain();
  }
  const main = plan.members
    .filter((row) => row.scope !== "side")
    .map((row) => row.id);
  for (let i = 0; i < main.length; i += 100) {
    await eachList(
      native,
      { includedThreadIds: main.slice(i, i + 100) },
      100,
      async (rows) => {
        if (rows.length) throw uncertain();
      },
    );
  }
  if (plan.sideIds.length)
    await eachList(
      native,
      { attachedToThreadId: plan.root.id, includedThreadIds: plan.sideIds },
      64,
      async (rows) => {
        if (rows.length) throw uncertain();
      },
    );
}

export async function deleteThread(
  native: Native,
  visible: Visible,
  a: z.infer<typeof threadDeleteRequest>,
  confirm: () => () => void,
  checkSession: () => void,
) {
  if (!native.state().threadDeletion)
    throw new Problem("runtime.deleteUnsupported");
  const run = async () => {
    const generation = native.state().generation;
    const plan = await planDelete(native, visible, a.threadId);
    const expected = hash(JSON.stringify([salt, generation, plan]));
    checkSession();
    if (a.op === "preview")
      return {
        expected,
        threadId: plan.root.id,
        title: plan.root.name || plan.root.preview,
        cwd: plan.root.cwd,
        archived: plan.root.archived,
        members: plan.members
          .filter((row) => row.scope !== "root")
          .map((row) => ({
            id: row.id,
            title: (row.name || row.preview).slice(0, 200),
            scope: row.scope,
          })),
      };
    if (a.expected !== expected || native.state().generation !== generation)
      throw stale();
    await authorized(plan.root.cwd);
    checkSession();
    if (native.state().generation !== generation) throw stale();
    try {
      z.strictObject({}).parse(
        await native.call("thread/delete", {
          threadId: plan.root.id,
          ...(plan.sideIds.length ? { savedSideChatIds: plan.sideIds } : {}),
        }),
      );
      await verifyRemoved(native, plan);
      if (native.state().generation !== generation) throw uncertain();
    } catch {
      throw uncertain();
    }
    return { deleted: plan.members.map((row) => row.id) };
  };
  if (a.op === "preview") return run();
  const release = confirm();
  try {
    return await run();
  } finally {
    release();
  }
}
