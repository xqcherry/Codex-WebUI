import { isUserLayer, managedSetting } from "./config-capabilities.mts";
import { lstat, opendir, realpath } from "node:fs/promises";
import { join } from "node:path";
import { z } from "zod";
import {
  configFile,
  readSettings,
  writeSettings,
  exclusiveConfig,
} from "./config-file.mts";
import {
  Problem,
  requireCapability,
  nativeResult,
  type connectNative,
} from "./native.mts";
import { authorized } from "./projects.mts";
import { hash, home, secret } from "./runtime.mts";
import type { Summary } from "../../packages/protocol/src/local-threads.mts";

const threadId = z.string().uuid().optional();
const version = z.string().regex(/^[a-f0-9]{64}$/);
const expected = { version, threadId };
export const memoriesRequest = z.discriminatedUnion("op", [
  z.strictObject({ op: z.literal("read"), threadId }),
  z.strictObject({ op: z.literal("enable"), ...expected }),
  z.strictObject({
    op: z.literal("save"),
    ...expected,
    use: z.boolean(),
    generate: z.boolean(),
  }),
  z.strictObject({ op: z.literal("reset"), ...expected }),
]);
type Native = Awaited<ReturnType<typeof connectNative>>;
const stateInfo = z.object({
  v2ConsolidatedThreads: z.number().int().nonnegative(),
  v2Ready: z.boolean(),
});
const keys = [
  "features.memories",
  "memories.use_memories",
  "memories.generate_memories",
];
const memoryRequirements = z.object({
  requirements: z
    .object({
      featureRequirements: z
        .object({ memories: z.boolean().optional() })
        .nullish(),
    })
    .nullish(),
});
const salt = secret();
const changed = () => new Problem("config.memoryChanged");
const resetUnconfirmed = () => new Problem("config.memoryClearUnknown");
const ack = z.strictObject({});
const roots = ["memories", "memories_v2", "memories_extensions"];

async function checkRoots(verify = false) {
  for (const name of roots) {
    const path = join(home, name);
    const st = await lstat(path).catch((error) => {
      if (error.code === "ENOENT") return null;
      throw error;
    });
    if (!st) continue;
    if (
      !st.isDirectory() ||
      st.uid !== process.getuid!() ||
      st.mode & 0o002 ||
      (await realpath(path)) !== path
    )
      throw new Problem("config.memoryPath");
    if (verify) {
      const dir = await opendir(path);
      try {
        if (await dir.read()) throw resetUnconfirmed();
      } finally {
        await dir.close();
      }
    }
  }
}

export async function memories(
  native: Native,
  visible: (id: string) => Promise<Summary>,
  a: z.infer<typeof memoriesRequest>,
  lock: () => () => void,
  checkSession: () => void,
) {
  requireCapability(native, "memories");
  async function snapshot() {
    const generation = native.state().generation;
    const t = a.threadId ? await visible(a.threadId) : undefined;
    const cwd = t && (await authorized(t.cwd));
    const file = await configFile();
    const user = await readSettings(native, "memories", file.path);
    const effective = cwd
      ? await readSettings(native, "memories", file.path, cwd)
      : user;
    const { layer } = user;
    const { requirements } = nativeResult(
      "configRequirements/read",
      memoryRequirements,
      await native.call("configRequirements/read", null),
    );
    const locked = keys.map(
      (key, i) =>
        [user, effective].some(
          ({ origins, layer }) =>
            !!layer.disabledReason || managedSetting(origins, key, file.path),
        ) ||
        (i === 0 &&
          typeof requirements?.featureRequirements?.memories === "boolean"),
    );
    const status = nativeResult(
      "memory/status",
      stateInfo,
      await native.call("memory/status", {}),
    );
    if (native.state().generation !== generation) throw changed();
    const generate = effective.config.memories?.generate_memories ?? true;
    const use = effective.config.memories?.use_memories ?? true;
    const enabled = effective.config.features?.memories ?? false;
    const version = hash(
      JSON.stringify([
        salt,
        generation,
        file.version,
        layer.version,
        t?.id,
        cwd,
        t?.archived,
        locked,
        enabled,
        use,
        generate,
      ]),
    );
    return {
      file,
      layer,
      generation,
      t,
      info: {
        version,
        enabled,
        use,
        generate,
        locked,
        sources: keys.map((key, i) => {
          const origin =
            effective.origins[key] ?? effective.origins[key.split(".")[0]];
          return locked[i]
            ? "managed"
            : origin && isUserLayer(origin.name, file.path)
              ? "user"
              : "default";
        }),
        status,
        archived: !!t?.archived,
      },
    };
  }

  if (a.op === "read") {
    const { info } = await snapshot();
    checkSession();
    return info;
  }
  return exclusiveConfig(async () => {
    const release = lock();
    try {
      const before = await snapshot();
      const { info, generation, t } = before;
      if (a.version !== info.version) throw changed();
      checkSession();
      if (a.op === "reset") {
        if (!info.enabled) throw changed();
        await checkRoots();
        checkSession();
        if (native.state().generation !== generation) throw changed();
        try {
          nativeResult(
            "memory/reset",
            ack,
            await native.call("memory/reset", null),
          );
          await checkRoots(true);
          const status = nativeResult(
            "memory/status",
            stateInfo,
            await native.call("memory/status", {}),
          );
          if (
            status.v2ConsolidatedThreads !== 0 ||
            native.state().generation !== generation
          )
            throw resetUnconfirmed();
          return { ...info, status, reset: true };
        } catch {
          throw resetUnconfirmed();
        }
      }
      const edits: { keyPath: string; value: boolean }[] = [];
      const add = (i: number, value: boolean) => {
        if (info.locked[i]) throw new Problem("config.memoryManaged");
        edits.push({ keyPath: keys[i], value });
      };
      if (a.op === "enable") {
        if (info.enabled) throw changed();
        add(0, true);
      } else {
        if (!info.enabled) throw changed();
        if (a.use !== info.use) add(1, a.use);
        if (a.generate !== info.generate) add(2, a.generate);
      }
      if (!edits.length) return info;
      if (a.op === "save" && a.generate !== info.generate && t && !t.archived) {
        const { thread } = await native.call("thread/read", {
          threadId: t.id,
          includeTurns: false,
        });
        if (
          thread?.id !== t.id ||
          thread.cwd !== t.cwd ||
          !["idle", "notLoaded"].includes(thread.status?.type)
        )
          throw new Problem("config.memoryBusy");
        await authorized(t.cwd);
      }
      checkSession();
      if (native.state().generation !== generation) throw changed();
      const after = await writeSettings(
        native,
        "memories",
        before,
        edits,
        snapshot,
      );
      if (
        a.op === "enable"
          ? !after.info.enabled
          : !after.info.enabled ||
            after.info.use !== a.use ||
            after.info.generate !== a.generate
      )
        throw new Problem("config.memoryWriteUnknown");
      if (a.op === "save" && a.generate !== info.generate && t && !t.archived) {
        try {
          checkSession();
          requireCapability(native, "memoryMode");
          nativeResult(
            "thread/memoryMode/set",
            ack,
            await native.call("thread/memoryMode/set", {
              threadId: t.id,
              mode: a.generate ? "enabled" : "disabled",
            }),
          );
        } catch {
          return { ...after.info, threadUpdated: false };
        }
        return { ...after.info, threadUpdated: true };
      }
      return after.info;
    } finally {
      release();
    }
  });
}
