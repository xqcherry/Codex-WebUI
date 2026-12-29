import { hash } from "./runtime.mts";
import { z } from "zod";
import { store } from "./settings.mts";
import { automaticProxy, type ProxyMode } from "./desktop-proxy.mts";
import { exclusiveConfig } from "./config-file.mts";
import { Problem, type connectNative } from "./native.mts";

const address = z
  .string()
  .trim()
  .max(512)
  .transform((input, ctx) => {
    // Accept only an HTTP(S) authority, not credentials, paths or a PAC URL.
    if (
      /^https?:\/\/(?:\[[0-9a-f:.]+\]|[a-z0-9_.-]+)(?::[0-9]{1,5})?\/?$/i.test(
        input,
      )
    ) {
      try {
        const url = new URL(input);
        if (url.port !== "0") return url.origin;
      } catch {}
    }
    ctx.addIssue({
      code: "custom",
      message: "请输入不含账号密码的 HTTP/HTTPS 代理地址",
    });
    return z.NEVER;
  });
const proxy = z.discriminatedUnion("mode", [
  z.strictObject({ mode: z.literal("auto") }),
  z.strictObject({ mode: z.literal("manual"), address }),
]);
const version = z.string().length(64).optional();
const stamp = (config: ProxyMode) => hash(JSON.stringify(config));
const request = z.discriminatedUnion("op", [
  z.strictObject({ op: z.literal("read") }),
  z.strictObject({ op: z.literal("save"), config: proxy, version }),
  z.strictObject({ op: z.literal("apply"), version }),
]);
export const sameProxy = (a: ProxyMode, b: ProxyMode) =>
  a.mode === b.mode &&
  (a.mode === "auto" || (b.mode === "manual" && a.address === b.address));

export async function networkSettings() {
  const data = await store<ProxyMode>("network", proxy, automaticProxy).catch(
    () => ({
      get: () => automaticProxy,
      locked: true,
      revalidate: async () => {},
      update: async (_: (old: ProxyMode) => ProxyMode) => {
        throw new Problem("proxy.readFailed");
      },
    }),
  );
  return {
    initial: data.get(),
    async handle(
      body: unknown,
      native: Awaited<ReturnType<typeof connectNative>> | null,
      idle: () => boolean,
    ) {
      const parsed = request.safeParse(body);
      if (!parsed.success) throw new Problem("proxy.invalidAddress");
      const action = parsed.data;
      const view = (notice?: string) => {
        const state = native?.state();
        const config = data.get();
        const applied = native?.proxyMode();
        return {
          config,
          version: stamp(config),
          source: state?.proxySource ?? null,
          online: !!state?.online,
          pending: !applied || !sameProxy(config, applied),
          locked: data.locked,
          notice,
        };
      };
      if (action.op === "read") {
        try {
          await data.revalidate();
        } catch (cause) {
          throw new Problem("proxy.readFailed", { cause });
        }
        return view();
      }
      return exclusiveConfig(async () => {
        await data.revalidate();
        if (action.version && action.version !== stamp(data.get()))
          throw new Problem("config.changed");
        if (action.op === "save") await data.update(() => action.config);
        if (!native)
          return view("配置已保存。请从启动器重启服务以重新连接 Codex");
        if (data.locked && action.op === "apply")
          throw new Problem("proxy.invalidConfig");
        const state = native.state();
        const next = data.get();
        if (state.online && sameProxy(next, native.proxyMode())) return view();
        if (!idle() || (!state.online && state.attempt !== -1))
          return view("配置已保存。请等待任务、审批或重连结束，再点击应用");
        try {
          if (state.online) {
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
              return view("配置已保存。尚未确认原生线程全部空闲，请稍后应用");
            for (const id of loaded.data) {
              if (!z.string().uuid().safeParse(id).success)
                return view(
                  "配置已保存。尚未确认原生线程全部空闲，请稍后应用",
                );
              const { thread } = await native.call(
                "thread/read",
                { threadId: id },
                5000,
              );
              const status = thread?.status?.type;
              if (
                thread?.id !== id ||
                !["idle", "notLoaded", "systemError"].includes(status)
              )
                return view("配置已保存。请等待原生任务结束，再点击应用");
              // A failed turn can leave the thread in systemError even after
              // its writer stopped. Confirm the latest turn is terminal.
              if (status !== "idle") {
                const { data } = await native.call(
                  "thread/turns/list",
                  {
                    threadId: id,
                    limit: 1,
                    sortDirection: "desc",
                  },
                  5000,
                );
                if (
                  !Array.isArray(data) ||
                  (data.length &&
                    !["completed", "failed", "interrupted"].includes(
                      data[0]?.status,
                    ))
                )
                  return view("配置已保存。尚未确认原生轮次结束，请稍后应用");
              }
            }
          }
          if (!idle() || native.state().generation !== state.generation)
            return view("配置已保存。连接状态已变化，请稍后应用");
          await native.applyProxy(next);
        } catch {
          return view("配置已保存，尚未应用。请等待当前请求结束后重试");
        }
        return view("正在重连 Codex 后台。连接就绪后可发送消息验证");
      });
    },
  };
}
