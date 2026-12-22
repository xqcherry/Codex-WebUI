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
  if (checking) throw new Problem("正在核对本机版本");
  checking = true;
  try {
    const state = native.state();
    if (!state.online) throw new Problem("请等待本机服务重连");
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
    if (expected !== token)
      throw new Problem("已安装版本或连接发生变化，请重新检查");
    return await exclusiveConfig(async () => {
      const check = () => {
        if (!idle() || native.state().generation !== state.generation)
          throw new Problem("请先处理登录、运行任务、审批或待重试消息");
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
        throw new Problem("尚未核对全部原生线程");
      for (const threadId of loaded.data) {
        const { thread } = await native.call("thread/read", { threadId }, 5000);
        if (thread?.id !== threadId || thread.status?.type !== "idle")
          throw new Problem("原生线程尚未空闲");
      }
      if ((await installed()).id !== id)
        throw new Problem("安装入口已变化，请重新检查");
      check();
      await native.retire();
      for (let i = 0; i < 150; i++) {
        const current = native.state();
        if (current.online && current.generation > state.generation) {
          if (current.version !== version)
            throw new Problem("重连后实际版本与预览不符，请重新核对");
          return { version: version ?? "?", generation: current.generation };
        }
        if (current.attempt === -1) break;
        await delay(200);
      }
      throw new Problem("尚未确认重连，请在本机诊断核对状态");
    });
  } catch (e) {
    if (e instanceof SetupProblem) throw new Problem(e.message);
    throw e;
  } finally {
    checking = false;
  }
}
