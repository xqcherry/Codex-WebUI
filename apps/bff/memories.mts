import { lstat, opendir, realpath } from "node:fs/promises";
import { join } from "node:path";
import { z } from "zod";
import { configFile, exclusiveConfig } from "./config-file.mts";
import { Problem, type connectNative } from "./native.mts";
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
const readConfig = z.object({
  config: z.object({
    features: z.object({ memories: z.boolean() }),
    memories: z
      .object({
        use_memories: z.boolean().optional(),
        generate_memories: z.boolean().optional(),
      })
      .nullish(),
  }),
  origins: z.record(
    z.string(),
    z.object({
      name: z.object({
        type: z.string(),
        file: z.string().optional(),
        profile: z.string().nullish(),
      }),
    }),
  ),
  layers: z
    .array(
      z.object({
        name: z.object({
          type: z.string(),
          file: z.string().optional(),
          profile: z.string().nullish(),
        }),
        version: z.string(),
      }),
    )
    .nullable(),
});
const salt = secret();
const changed = () => new Problem("记忆设置已变化，请刷新后重新确认");
const resetUnconfirmed = () => new Problem("清空结果尚未核对，请刷新后检查");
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
      throw new Problem("本机记忆目录路径或权限异常");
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
  if (!native.state().memories)
    throw new Problem("当前 CLI 未验证本机记忆协议");
  async function snapshot() {
    const generation = native.state().generation;
    const t = a.threadId ? await visible(a.threadId) : undefined;
    const cwd = t && (await authorized(t.cwd));
    const file = await configFile();
    const options = { includeLayers: true };
    const user = readConfig.parse(await native.call("config/read", options));
    const effective = cwd
      ? readConfig.parse(await native.call("config/read", { ...options, cwd }))
      : user;
    const isUser = (name?: (typeof user.origins)[string]["name"]) =>
      name?.type === "user" && name.file === file.path && name.profile == null;
    const layer = user.layers?.find((item) => isUser(item.name));
    if (!layer) throw new Problem("CLI 未公开本机用户配置版本");
    const { requirements } = await native.call("configRequirements/read", {});
    const locked = keys.map(
      (key, i) =>
        [user, effective].some(({ origins }) => {
          const origin = origins[key] ?? origins[key.split(".")[0]];
          return !!origin && !isUser(origin.name);
        }) ||
        (i === 0 &&
          typeof requirements?.featureRequirements?.memories === "boolean"),
    );
    const status = stateInfo.parse(await native.call("memory/status", {}));
    if (native.state().generation !== generation) throw changed();
    const generate = effective.config.memories?.generate_memories ?? true;
    const use = effective.config.memories?.use_memories ?? true;
    const enabled = effective.config.features.memories;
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
        sources: keys.map((key,i) => {
          const origin = effective.origins[key] ?? effective.origins[key.split(".")[0]];
          return locked[i] ? "managed" : origin && isUser(origin.name) ? "user" : "default";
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
      const { info, file, layer, generation, t } = await snapshot();
      if (a.version !== info.version) throw changed();
      checkSession();
      if (a.op === "reset") {
        if (!info.enabled) throw changed();
        await checkRoots();
        checkSession();
        if (native.state().generation !== generation) throw changed();
        try {
          ack.parse(await native.call("memory/reset", {}));
          await checkRoots(true);
          const status = stateInfo.parse(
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
      const edits: {
        keyPath: string;
        value: boolean;
        mergeStrategy: "replace";
      }[] = [];
      const add = (i: number, value: boolean) => {
        if (info.locked[i]) throw new Problem("记忆设置受项目或管理员配置覆盖");
        edits.push({ keyPath: keys[i], value, mergeStrategy: "replace" });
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
          throw new Problem("请先结束当前会话的运行再更改记忆");
        await authorized(t.cwd);
      }
      checkSession();
      if (native.state().generation !== generation) throw changed();
      const result = await native.call("config/batchWrite", {
        edits,
        filePath: file.path,
        expectedVersion: layer.version,
        reloadUserConfig: true,
      });
      const after = await snapshot();
      if (
        result?.status !== "ok" ||
        result.filePath !== file.path ||
        result.version !== after.layer.version ||
        after.generation !== generation ||
        (a.op === "enable"
          ? !after.info.enabled
          : !after.info.enabled ||
            after.info.use !== a.use ||
            after.info.generate !== a.generate)
      )
        throw new Problem("CLI 写入已返回，请刷新后核对记忆设置");
      if (a.op === "save" && a.generate !== info.generate && t && !t.archived) {
        try {
          checkSession();
          ack.parse(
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
