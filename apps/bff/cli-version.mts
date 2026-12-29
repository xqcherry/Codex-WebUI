import { stat, realpath } from "node:fs/promises";
import { setTimeout as delay } from "node:timers/promises";
import { z } from "zod";
import { codexLauncher, probe, SetupProblem } from "./compat.mts";
import { Problem, type connectNative } from "./native.mts";
import { hash } from "./runtime.mts";
import { exclusiveConfig } from "./config-file.mts";

let checking = false;
async function installed() {
  const exe = await realpath(await codexLauncher());
  const info = await stat(exe, { bigint: true });
  return {
    exe,
    id: hash([exe, info.dev, info.ino, info.ctimeNs, info.size].join(":")),
  };
}
export async function cliVersion(
  native: Awaited<ReturnType<typeof connectNative>>,
  body: unknown,
  idle: () => boolean,
) {
  const { expected } = z
    .strictObject({ expected: z.string().length(64).optional() })
    .parse(body);
  if (checking) throw new Problem("runtime.versionBusy");
  checking = true;
  try {
    const state = native.state();
    if (!state.online) throw new Problem("runtime.reconnecting");
    const { exe, id } = await installed();
    const { version } = await probe(exe, process.env);
    const token = hash(
      JSON.stringify([id, state.version, state.generation, version]),
    );
    if (!expected)
      return {
        expected: token,
        running: state.version ?? "?",
        installed: version ?? "?",
        generation: state.generation,
      };
    if (expected !== token) throw new Problem("runtime.versionChanged");
    return await exclusiveConfig(async () => {
      const check = () => {
        if (!idle() || native.state().generation !== state.generation)
          throw new Problem("runtime.reloadBusy");
      };
      check();
      const loaded = await native.call(
        "thread/loaded/list",
        { limit: 100 },
        5000,
      );
      if (
        !Array.isArray(loaded.data) ||
        loaded.nextCursor !== null ||
        loaded.data.length > 100
      )
        throw new Problem("runtime.threadsUnverified");
      for (const threadId of loaded.data) {
        const { thread } = await native.call("thread/read", { threadId }, 5000);
        if (thread?.id !== threadId || thread.status?.type !== "idle")
          throw new Problem("runtime.threadsBusy");
      }
      if ((await installed()).id !== id)
        throw new Problem("runtime.installChanged");
      check();
      await native.retire();
      for (let i = 0; i < 150; i++) {
        const current = native.state();
        if (current.online && current.generation > state.generation) {
          if (current.version !== version)
            throw new Problem("runtime.versionMismatch");
          return { version: version ?? "?", generation: current.generation };
        }
        if (current.attempt === -1) break;
        await delay(200);
      }
      throw new Problem("runtime.reloadUnconfirmed");
    });
  } catch (e) {
    if (e instanceof SetupProblem)
      throw new Problem("runtime.setup", { cause: e });
    throw e;
  } finally {
    checking = false;
  }
}
