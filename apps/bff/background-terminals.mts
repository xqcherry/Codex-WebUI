import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { Problem, type connectNative } from "./native.mts";
import { authorized } from "./projects.mts";
import { hash } from "./runtime.mts";

const id = z.string().min(1).max(256);
const thread = {
  threadId: z.string().uuid(),
  cwd: z.string().min(1).max(4096),
};
const version = z.string().length(64);
const input = z.discriminatedUnion("op", [
  z.strictObject({ ...thread, op: z.literal("list") }),
  z.strictObject({
    ...thread,
    op: z.literal("terminate"),
    processId: id,
    itemId: id,
    version,
  }),
  z.strictObject({ ...thread, op: z.literal("clean"), version }),
]);
const page = z.object({
  data: z.array(
    z.object({
      itemId: id,
      processId: id,
      command: z.string(),
      cwd: z.string(),
    }),
  ),
  nextCursor: z.string().nullable(),
});

export function backgroundTerminals(
  app: FastifyInstance,
  native: Awaited<ReturnType<typeof connectNative>>,
  scope: (id: string) => Promise<{
    cwd: string;
    archived: boolean;
    owned: boolean;
    output: (itemId: string, processId: string) => string | undefined;
  }>,
  busy: Set<string>,
) {
  const { call } = native;
  async function snapshot(a: z.infer<typeof input>) {
    const state = native.state();
    if (!state.backgroundTerminals || !state.online)
      throw new Problem("runtime.terminalsUnsupported");
    const target = await scope(a.threadId);
    if ((await authorized(target.cwd)) !== a.cwd)
      throw new Problem("thread.projectMismatch");
    if (target.archived) throw new Problem("thread.archived");
    if (!target.owned) {
      const { thread } = await call("thread/read", { threadId: a.threadId });
      if (thread?.id !== a.threadId || thread.cwd !== target.cwd)
        throw new Problem("thread.changed");
      if (thread.status?.type === "notLoaded")
        return { loaded: false as const, terminals: [], version: "" };
    }
    const ids = new Set<string>();
    const visited = new Set<string>();
    const rows = [];
    let cursor: string | null = null;
    do {
      const r = page.safeParse(
        await call("thread/backgroundTerminals/list", {
          threadId: a.threadId,
          limit: 64,
          cursor,
        }),
      );
      if (!r.success) throw new Problem("runtime.terminalList");
      for (const terminal of r.data.data) {
        if (ids.has(terminal.processId))
          throw new Problem("thread.terminalListChanged");
        ids.add(terminal.processId);
        rows.push({
          ...terminal,
          command: terminal.command.slice(0, 4096),
          cwd: terminal.cwd.slice(0, 4096),
          output: target.output(terminal.itemId, terminal.processId),
        });
      }
      cursor = r.data.nextCursor;
      if (cursor !== null && (visited.has(cursor) || visited.size >= 7))
        throw new Problem("runtime.terminalPages");
      if (cursor !== null) visited.add(cursor);
    } while (cursor !== null);
    if (state.generation !== native.state().generation)
      throw new Problem("thread.terminalListChanged");
    const identities = rows
      .map(({ itemId, processId }) => JSON.stringify([itemId, processId]))
      .sort();
    return {
      loaded: true as const,
      terminals: rows,
      version: hash(
        JSON.stringify([state.generation, target.cwd, a.threadId, identities]),
      ),
      generation: state.generation,
    };
  }
  app.post("/api/v1/background-terminals", async (r) => {
    const a = input.parse(r.body);
    if (a.op === "list") return snapshot(a);
    if (busy.has(a.threadId)) throw new Problem("operation.busy");
    busy.add(a.threadId);
    try {
      const current = await snapshot(a);
      if (
        !current.loaded ||
        !current.terminals.length ||
        current.version !== a.version
      )
        throw new Problem("thread.terminalListChanged");
      if (
        a.op === "terminate" &&
        !current.terminals.some(
          (t) => t.itemId === a.itemId && t.processId === a.processId,
        )
      )
        throw new Problem("thread.terminalListChanged");
      await authorized(a.cwd);
      if (current.generation !== native.state().generation)
        throw new Problem("thread.terminalListChanged");
      if (a.op === "terminate") {
        const result = await call("thread/backgroundTerminals/terminate", {
          threadId: a.threadId,
          processId: a.processId,
        });
        if (result?.terminated !== true)
          throw new Problem("thread.terminalListChanged");
      } else {
        await call("thread/backgroundTerminals/clean", {
          threadId: a.threadId,
        });
      }
      return snapshot(a);
    } finally {
      busy.delete(a.threadId);
    }
  });
}
