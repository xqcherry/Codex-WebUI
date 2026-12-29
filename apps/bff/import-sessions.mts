import { createIssue } from "../../packages/protocol/src/issues.mts";
import { errorBody } from "./problem.mts";
import { createHash } from "node:crypto";
import { realpath } from "node:fs/promises";
import { basename, isAbsolute, relative, sep } from "node:path";
import { z } from "zod";
import { configFile } from "./config-file.mts";
import { withUserImportSource } from "./import-user-paths.mts";
import { NativeRejection, Problem, type connectNative } from "./native.mts";
import { authorized } from "./projects.mts";
import { hash, profile, secret } from "./runtime.mts";

const cwd = z.string().min(1).max(4096);
const source = z.enum(["claude-code", "cursor"]);
const token = z.string().regex(/^[a-f0-9]{64}$/);
const keys = z.array(token).min(1).max(8);
export const sessionImportRequest = z.discriminatedUnion("op", [
  z.strictObject({ op: z.literal("scan"), cwd, source }),
  z.strictObject({ op: z.literal("preview"), cwd, source, keys }),
  z.strictObject({
    op: z.literal("apply"),
    cwd,
    source,
    keys,
    expected: token,
  }),
]);
type Native = Awaited<ReturnType<typeof connectNative>>;
type Source = z.infer<typeof source>;
const maxSessions = 200;
const maxSessionAgeDays = 3650;
const maxSourceBytes = 32 * 1024 * 1024;
const scopeSalt = secret();
const uuid = z.string().uuid();
const detectedSession = z.object({
  path: z.string().min(1).max(4096),
  cwd,
  title: z.string().max(4096).nullish(),
});
type Input = {
  key: string;
  path: string;
  cwd: string;
  title: string | null;
  size: number;
};
const discovery = z.object({
  items: z
    .array(
      z.object({
        itemType: z.string(),
        cwd: z.string().nullish(),
        details: z.unknown(),
      }),
    )
    .max(64),
});
const sessions = z.object({
  sessions: z.array(detectedSession).max(maxSessions),
});
const importId = z.object({ importId: uuid });
const success = z.object({
  itemType: z.literal("SESSIONS"),
  source: z.string(),
  target: uuid,
  cwd,
  title: z.string().nullish(),
});
const typeResult = z.object({
  itemType: z.literal("SESSIONS"),
  successes: z.array(z.unknown()).max(8),
  failures: z.array(z.unknown()).max(32),
});
const receipt = importId.extend({
  itemTypeResults: z.array(typeResult).max(2),
});
const history = z.object({
  data: z.array(
    z.object({
      importId: uuid,
      completedAtMs: z.number(),
      successes: z.array(z.unknown()),
    }),
  ),
});
type History = z.infer<typeof history>["data"];
const pending = new WeakMap<Native, number>();
const changed = () => new Problem("integration.sessionChanged");
const uncertain = () => new Problem("integration.sessionImportUnknown");
const invalid = () => new Problem("integration.sessionList");

function sourceFile(path: string, origin: Source) {
  if (!isAbsolute(path)) return null;
  const rel = relative(profile.homeDirectory, path);
  const dir = origin === "claude-code" ? ".claude" : ".cursor";
  const parts = rel.split(sep);
  if (
    parts[0] !== dir ||
    parts[1] !== "projects" ||
    !rel.endsWith(".jsonl") ||
    (origin === "claude-code"
      ? parts.length !== 4
      : parts.length < 5 ||
        parts[3] !== "agent-transcripts" ||
        parts.includes("subagents"))
  )
    return null;
  return rel;
}

async function readInput(path: string, origin: Source, digest: boolean) {
  const rel = sourceFile(path, origin);
  if (!rel) throw changed();
  return withUserImportSource(rel, "preview", async (fd) => {
    // Require the actual source path that native discovery and its ledger use.
    if ((await realpath("/proc/self/fd/" + fd.fd)) !== path) throw changed();
    const before = await fd.stat({ bigint: true });
    if (before.size > BigInt(maxSourceBytes) || before.size < 1n)
      throw new Problem("integration.sessionFileLimit");
    const sum = createHash("sha256");
    if (digest) {
      const stream = fd.createReadStream({
        autoClose: false,
        start: 0,
        end: Number(before.size) - 1,
      });
      let read = 0;
      for await (const data of stream) {
        sum.update(data);
        read += data.length;
      }
      if (
        BigInt(read) !== before.size ||
        (await fd.stat({ bigint: true })).ctimeNs !== before.ctimeNs
      )
        throw changed();
    }
    return {
      size: Number(before.size),
      digest: digest ? sum.digest("hex") : "",
    };
  });
}

async function inventory(native: Native, project: string, origin: Source) {
  const result = discovery.safeParse(
    await native.call("externalAgentConfig/detect", {
      cwds: [],
      includeHome: true,
      migrationSource: origin,
      maxSessionAgeDays,
      maxSessions,
    }),
  );
  if (!result.success) throw invalid();
  const entries = new Map<string, Input>();
  let incomplete = false;
  for (const item of result.data.items) {
    if (item.itemType !== "SESSIONS") continue;
    const parsed = sessions.safeParse(item.details);
    if (item.cwd || !parsed.success) throw invalid();
    for (const row of parsed.data.sessions) {
      if (
        !isAbsolute(row.cwd) ||
        (await realpath(row.cwd).catch(() => null)) !== project
      )
        continue;
      const file = await readInput(row.path, origin, false).catch(
        () => undefined,
      );
      if (!file) {
        incomplete = true;
        continue;
      }
      const key = hash(JSON.stringify([scopeSalt, project, origin, row.path]));
      entries.set(key, {
        key,
        path: row.path,
        cwd: project,
        title: row.title ?? null,
        size: file.size,
      });
      if (entries.size > maxSessions) throw invalid();
    }
  }
  return { entries, incomplete };
}

async function imported(native: Native) {
  const result = history.safeParse(
    await native.call("externalAgentConfig/import/readHistories", {}),
  );
  if (!result.success) throw uncertain();
  return result.data.data;
}
function known(rows: History, project: string, origin: Source) {
  const result = new Map<string, z.infer<typeof success>>();
  for (const row of [...rows].sort(
    (a, b) => b.completedAtMs - a.completedAtMs,
  )) {
    for (const item of row.successes) {
      const entry = success.safeParse(item);
      if (
        entry.success &&
        entry.data.cwd === project &&
        sourceFile(entry.data.source, origin) &&
        !result.has(entry.data.source)
      )
        result.set(entry.data.source, entry.data);
    }
  }
  return result;
}

async function submit(
  native: Native,
  origin: Source,
  rows: Input[],
  generation: number,
) {
  if (pending.get(native) === generation) throw uncertain();
  let id: string | undefined;
  let finish!: (value: z.infer<typeof receipt> | null) => void;
  const result = new Promise<z.infer<typeof receipt> | null>((resolve) => {
    finish = resolve;
  });
  const beforeResponse: unknown[] = [];
  function consume(params: unknown) {
    if (importId.safeParse(params).data?.importId !== id) return;
    pending.delete(native);
    finish(receipt.safeParse(params).data ?? null);
  }
  const notice = (event: { method?: string; params?: unknown }) => {
    if (event.method !== "externalAgentConfig/import/completed") return;
    if (id) consume(event.params);
    else if (beforeResponse.length < 8) beforeResponse.push(event.params);
  };
  const lost = () => {
    pending.delete(native);
    finish(null);
  };
  native.events.on("notice", notice);
  native.events.once("lost", lost);
  pending.set(native, generation);
  try {
    const response = importId.safeParse(
      await native.call("externalAgentConfig/import", {
        migrationSource: origin,
        providerId: origin,
        migrationItems: [
          {
            itemType: "SESSIONS",
            description: "Import selected project sessions",
            details: {
              sessions: rows.map(({ path, cwd, title }) => ({
                path,
                cwd,
                title,
              })),
            },
          },
        ],
      }),
    );
    if (!response.success) throw uncertain();
    id = response.data.importId;
    beforeResponse.forEach(consume);
    // Once accepted, wait for native completion or loss of that generation.
    // A browser disconnect is not a cancellation of the native mutation.
    const complete = await result;
    if (!complete || native.state().generation !== generation)
      throw uncertain();
    return complete;
  } catch (e) {
    if (!id && e instanceof NativeRejection) pending.delete(native);
    throw uncertain();
  } finally {
    native.events.off("notice", notice);
    native.events.off("lost", lost);
  }
}

export async function importSessions(
  native: Native,
  a: z.infer<typeof sessionImportRequest>,
  lock: () => () => void,
) {
  if (!native.state().projectImport)
    throw new Problem("runtime.sessionImportUnsupported");
  const project = await authorized(a.cwd);
  const origin = a.source;
  const generation = native.state().generation;
  const { entries, incomplete } = await inventory(native, project, origin);
  const previous = known(await imported(native), project, origin);
  const publicRow = ({ key, title, size, path }: Input) => ({
    key,
    title,
    size,
    file: basename(path),
    update: previous.has(path),
  });
  if (a.op === "scan") {
    const index = await native.threads();
    const checked = await Promise.all(
      [...previous.values()].slice(0, 12).map(async (row) => {
        const thread = await index.find(row.target).catch(() => null);
        return thread?.cwd === project
          ? {
              id: row.target,
              title: thread.name ?? row.title ?? null,
              archived: thread.archived,
            }
          : null;
      }),
    );
    await authorized(project);
    return {
      rows: [...entries.values()].map(publicRow),
      recent: checked.filter((item) => item !== null),
      maxSessions,
      maxSessionAgeDays,
      incomplete,
    };
  }
  if (new Set(a.keys).size !== a.keys.length)
    throw new Problem("integration.duplicateImport");
  const rows = a.keys.map((key) => {
    const item = entries.get(key);
    if (!item) throw changed();
    return item;
  });
  const config = (await configFile()).version;
  const digest = async () =>
    Promise.all(
      rows.map(async (row) => [
        row.key,
        row.path,
        row.title,
        previous.get(row.path)?.target ?? null,
        (await readInput(row.path, origin, true)).digest,
      ]),
    );
  const before = await digest();
  const expected = hash(
    JSON.stringify([scopeSalt, origin, project, generation, config, before]),
  );
  if (a.op === "preview") return { expected, rows: rows.map(publicRow) };
  if (expected !== a.expected) throw changed();

  const release = lock();
  try {
    await authorized(project);
    if (
      (await configFile()).version !== config ||
      JSON.stringify(await digest()) !== JSON.stringify(before) ||
      native.state().generation !== generation
    )
      throw changed();
    const complete = await submit(native, origin, rows, generation);
    const persisted = (await imported(native)).find(
      (row) => row.importId === complete.importId,
    );
    if (!persisted) throw uncertain();
    const confirmed = new Map<string, z.infer<typeof success>>();
    const nativeRows = complete.itemTypeResults.flatMap((r) => r.successes);
    for (const value of persisted.successes) {
      const entry = success.safeParse(value);
      if (
        entry.success &&
        entry.data.cwd === project &&
        nativeRows.some((row) => {
          const match = success.safeParse(row).data;
          return (
            match?.source === entry.data.source &&
            match.target === entry.data.target &&
            match.cwd === project
          );
        })
      )
        confirmed.set(entry.data.source, entry.data);
    }
    const index = await native.threads();
    const results = await Promise.all(
      rows.map(async (row) => {
        const confirmedRow = confirmed.get(row.path);
        if (confirmedRow) {
          const thread = await index
            .find(confirmedRow.target)
            .catch(() => null);
          if (thread?.cwd === project)
            return {
              key: row.key,
              title: thread.name ?? row.title,
              threadId: thread.id,
              archived: thread.archived,
              done: true,
            };
        }
        return {
          key: row.key,
          title: row.title,
          done: false,
          ...errorBody(createIssue("integration.importUnconfirmed")),
        };
      }),
    );
    if (native.state().generation !== generation) throw uncertain();
    await authorized(project);
    return {
      rows: results,
      notice: complete.itemTypeResults.some((r) => r.failures.length)
        ? "CLI 报告部分迁移结果需要核对"
        : undefined,
    };
  } finally {
    release();
  }
}
