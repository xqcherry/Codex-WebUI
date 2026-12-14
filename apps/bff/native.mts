import { execFileSync, spawn } from "node:child_process";
import { createInterface } from "node:readline";
import { EventEmitter } from "node:events";
import { home } from "./runtime.mts";
import { WEB_ORIGIN } from "../../packages/protocol/src/origin.mts";
import { localThreads } from "../../packages/protocol/src/local-threads.mts";
export class Problem extends Error {}
export async function connectNative() {
  if (
    execFileSync("codex", ["--version"], { encoding: "utf8" }).trim() !==
    "codex-cli 0.177.4"
  )
    throw Error("需要 codex-cli 0.177.4");
  const env = { ...process.env, CODEX_HOME: home };
  for (const k of [
    "CODEX_THREAD_ID",
    "CODEX_INTERNAL_ORIGINATOR_OVERRIDE",
    "CODEX_MANAGED_BY_NPM",
    "CODEX_SANDBOX",
  ])
    Reflect.deleteProperty(env, k);
  const child = spawn("codex", ["app-server", "--stdio"], {
    cwd: home,
    env,
    stdio: ["pipe", "pipe", "ignore"],
  });
  const events = new EventEmitter();
  let seq = 0,
    closed = false;
  const pending = new Map<number, (msg: any) => void>();
  function stop() {
    if (closed) return;
    closed = true;
    for (const cb of pending.values()) cb(null);
    child.kill();
    events.emit("closed");
  }
  child.once("exit", stop).once("error", stop);
  child.stdin.on("error", stop);
  function send(msg: unknown) {
    if (!closed) child.stdin.write(JSON.stringify(msg) + "\n");
  }
  function call(method: string, params: unknown = {}): Promise<any> {
    return new Promise((ok, fail) => {
      if (closed) return fail(new Problem("本机服务已停止"));
      const id = ++seq;
      const timeout = setTimeout(() => pending.get(id)?.(null), 45000);
      pending.set(id, (msg) => {
        clearTimeout(timeout);
        pending.delete(id);
        if (!msg)
          return fail(new Problem("请求结果未知，请刷新核对，不要重复提交"));
        if (msg.error) {
          const m = String(msg.error.message);
          if (
            method === "thread/read" &&
            /no rollout found|thread not found/i.test(m)
          )
            return ok({ thread: null });
          return fail(
            new Problem(
              /active writer/.test(m)
                ? "线程由其他客户端占用"
                : method + " 失败 (" + msg.error.code + ")",
            ),
          );
        }
        ok(msg.result);
      });
      send({ id, method, params });
    });
  }
  createInterface({ input: child.stdout }).on("line", (line) => {
    let msg;
    try {
      msg = JSON.parse(line);
    } catch {
      stop();
      return;
    }
    if (!msg?.method) pending.get(msg?.id)?.(msg);
    else if (msg.id != null) {
      if (!events.emit("request", msg))
        send({ id: msg.id, error: { code: -32601, message: "Unsupported" } });
    } else events.emit("notice", msg);
  });
  try {
    const info = await call("initialize", {
      clientInfo: { name: WEB_ORIGIN, version: "1.0.0" },
    });
    send({ method: "initialized" });
    const threads = () =>
      localThreads(home, info.codexHome, {
        read: async (threadId) =>
          (await call("thread/read", { threadId })).thread,
        list: (params) => call("thread/list", params),
      });
    await threads();
    return { threads, call, stop, send, events };
  } catch (e) {
    stop();
    throw e;
  }
}
