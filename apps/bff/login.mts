import type { FastifyInstance } from "fastify";
import type { access } from "./access.mts";
import { Problem, type connectNative } from "./native.mts";
import { z } from "zod";

type Session = ReturnType<ReturnType<typeof access>>;
export function login(
  app: FastifyInstance,
  native: Awaited<ReturnType<typeof connectNative>>,
  session: ReturnType<typeof access>,
) {
  const { events, call } = native;
  let busy = false;
  let pending:
    | { owner: Session; id: string; url: string; timer: NodeJS.Timeout }
    | undefined;
  function clear() {
    if (!pending) return;
    clearTimeout(pending.timer);
    pending.owner.close.delete(revoke);
    pending = undefined;
  }
  async function cancel() {
    const id = pending?.id;
    if (!id) return;
    await call("account/login/cancel", { loginId: id });
    if (pending?.id === id) clear();
  }
  function revoke() {
    const current = pending;
    void cancel().catch(() => {
      if (current === pending) clear();
    });
  }
  events.on("lost", clear);
  events.on("notice", ({ method, params }) => {
    if (
      method === "account/login/completed" &&
      pending &&
      params?.loginId === pending.id
    )
      clear();
  });
  app.post("/api/v1/login", async (r, res) => {
    res.header("Cache-Control", "no-store");
    const owner = session(r);
    const { op } = z
      .strictObject({ op: z.enum(["start", "cancel", "status"]) })
      .parse(r.body);
    if (op === "status")
      return { url: pending?.owner === owner ? pending.url : undefined };
    if (busy || (pending && pending.owner !== owner))
      throw new Problem("已有登录请求，请稍后再试");
    busy = true;
    try {
      if (op === "cancel") {
        await cancel();
        return {};
      }
      if (pending) return { url: pending.url };
      const a = await call("account/read", { refreshToken: false });
      if (a.account || !a.requiresOpenaiAuth)
        throw new Problem("当前账号或提供商无需登录，请刷新状态");
      if (session(r) !== owner) throw new Problem("配对已失效");
      const result = await call("account/login/start", { type: "chatgpt" });
      const id = result.loginId;
      const url = URL.parse(result.authUrl);
      if (
        session(r) !== owner ||
        !id ||
        result.type !== "chatgpt" ||
        !url ||
        url.origin !== "https://auth.openai.com" ||
        url.username ||
        url.password ||
        url.pathname !== "/oauth/authorize"
      ) {
        if (id) await call("account/login/cancel", { loginId: id });
        throw new Problem("本机登录地址核验失败，请检查 CLI 和配对状态");
      }
      pending = {
        owner,
        id,
        url: url.href,
        timer: setTimeout(revoke, 300000).unref(),
      };
      owner.close.add(revoke);
      return { url: pending.url };
    } finally {
      busy = false;
    }
  });
  return () => busy || !!pending;
}
