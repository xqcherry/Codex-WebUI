import { lstat, realpath } from "node:fs/promises";
import { basename, join, resolve, sep } from "node:path";
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import {
  localRuntime,
  type Summary,
} from "../../packages/protocol/src/local-threads.mts";
import { Problem, type connectNative } from "./native.mts";
import { authorized } from "./projects.mts";
import { home } from "./runtime.mts";
import { publicItem } from "./review.mts";
import type { NetworkIssue } from "./network-error.mts";

const id = z.string().uuid();
const child = z.object({
  id,
  parentThreadId: id,
  attachedToThreadId: z.null(),
  ephemeral: z.literal(false),
  extra: z.null(),
  cwd: z.string(),
  path: z.string(),
  source: z.object({
    subAgent: z.object({ thread_spawn: z.object({ parent_thread_id: id }) }),
  }),
  status: z.object({
    type: z.enum(["active", "idle", "systemError", "notLoaded"]),
  }),
  environments: z.unknown(),
  name: z.string().nullable(),
  preview: z.string(),
  agentNickname: z.string().nullable(),
  agentRole: z.string().nullable(),
});
type Child = z.infer<typeof child>;
type Native = Awaited<ReturnType<typeof connectNative>>;

export function spawnedChild(
  value: unknown,
  threadId: string,
  cwd: string,
): Child | undefined {
  const parsed = child.safeParse(value);
  if (!parsed.success) return;
  const row = parsed.data;
  if (
    row.id !== threadId ||
    row.cwd !== cwd ||
    row.source.subAgent.thread_spawn.parent_thread_id !== row.parentThreadId ||
    !row.path.startsWith(join(home, "sessions") + sep) ||
    resolve(row.path) !== row.path ||
    !basename(row.path).endsWith("-" + threadId + ".jsonl")
  )
    return;
  if (
    row.environments === null
      ? row.status.type !== "notLoaded"
      : !localRuntime({ ...row, parentThreadId: null }, threadId, cwd)
  )
    return;
  return row;
}

async function realChild(value: unknown, threadId: string, cwd: string) {
  const row = spawnedChild(value, threadId, cwd);
  if (!row) return;
  try {
    if ((await realpath(row.path)) !== row.path) return;
    const file = await lstat(row.path);
    if (file.isFile() && file.uid === process.getuid?.() && file.nlink === 1)
      return row;
  } catch {
    // A deleted or inaccessible rollout is not an authorized child transcript.
  }
}

const summary = (row: Child) => ({
  id: row.id,
  parentId: row.parentThreadId,
  nickname: row.agentNickname?.slice(0, 120),
  role: row.agentRole?.slice(0, 120),
  title: (row.name ?? row.preview).slice(0, 200),
  status: row.status.type,
});

export function subagents(
  app: FastifyInstance,
  native: Native,
  visible: (id: string) => Promise<Summary>,
  activeTurn: (threadId: string, rootId: string) => string | undefined,
  turnResult: (
    threadId: string,
    turn: { id: string; status: string; error?: unknown },
  ) => { status: string; error?: NetworkIssue },
) {
  const { call } = native;
  async function root(rootId: string) {
    if (!native.state().subagents || !native.state().online)
      throw new Problem("runtime.agentsUnsupported");
    const row = await visible(rootId);
    await authorized(row.cwd);
    if (row.archived) throw new Problem("thread.archived");
    return row;
  }
  async function scoped(rootId: string, threadId: string, current?: Summary) {
    const top = current ?? (await root(rootId));
    const path = [];
    const seen = new Set([threadId]);
    let cursor = threadId;
    for (let depth = 0; depth < 12 && cursor !== rootId; depth++) {
      const { thread } = await call("thread/read", { threadId: cursor });
      const row = await realChild(thread, cursor, top.cwd);
      if (!row || seen.has(row.parentThreadId))
        throw new Problem("thread.agentMissing");
      path.push(row);
      cursor = row.parentThreadId;
      seen.add(cursor);
    }
    if (cursor !== rootId || !path.length)
      throw new Problem("thread.agentMissing");
    return { root: top, path, child: path[0] };
  }
  app.post("/api/v1/subagents", async (r) => {
    const { rootId, threadId, cursor, childrenCursor } = z
      .strictObject({
        rootId: id,
        threadId: id.optional(),
        cursor: z.string().max(4096).optional(),
        childrenCursor: z.string().max(4096).optional(),
      })
      .parse(r.body);
    const top = await root(rootId);
    const scope = threadId ? await scoped(rootId, threadId, top) : undefined;
    const parent = scope?.child.id ?? top.id;
    const { data, nextCursor } = await call("thread/list", {
      parentThreadId: parent,
      sourceKinds: ["subAgentThreadSpawn"],
      cwd: top.cwd,
      limit: 50,
      cursor: childrenCursor,
    });
    // The direct-child filter is authoritative; recheck scope before exposing a row.
    const checked = await Promise.all(
      (data as unknown[]).map(async (row) => {
        const probe = z.object({ id }).safeParse(row);
        if (!probe.success) return;
        const result = await realChild(row, probe.data.id, top.cwd);
        return result?.parentThreadId === parent ? summary(result) : undefined;
      }),
    );
    const turns = scope
      ? await call("thread/turns/list", {
          threadId: scope.child.id,
          cursor,
          limit: 15,
          sortDirection: "desc",
          itemsView: "full",
        })
      : undefined;
    return {
      children: checked.filter(Boolean),
      childrenCursor: nextCursor,
      trail: scope?.path.map(summary).reverse() ?? [],
      activeTurn: scope && activeTurn(scope.child.id, top.id),
      history: turns && {
        nextCursor: turns.nextCursor,
        data: turns.data.reverse().map((turn: any) => ({
          id: turn.id,
          ...turnResult(scope!.child.id, turn),
          items: turn.items.map(publicItem),
        })),
      },
    };
  });
  return { scoped };
}
