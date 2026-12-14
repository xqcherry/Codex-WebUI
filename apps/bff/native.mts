import { realpath, access } from "node:fs/promises";
import { isAbsolute, join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { execFileSync, spawn } from "node:child_process";
import { createInterface } from "node:readline";
import { EventEmitter } from "node:events";
import { home } from "./runtime.mts";
import { WEB_ORIGIN } from "../../packages/protocol/src/origin.mts";
import { localThreads } from "../../packages/protocol/src/local-threads.mts";
export class Problem extends Error {}
export class SetupProblem extends Error {}
export class NativeRejection extends Problem {}
async function binary() {
  const paths = process.env.CODEX_BIN
    ? [process.env.CODEX_BIN]
    : (process.env.PATH ?? "")
        .split(":")
        .filter(isAbsolute)
        .map((d) => join(d, "codex"));
  for (const p of paths) {
    if (!isAbsolute(p)) throw new SetupProblem("CODEX_BIN 必须为绝对路径");
    try {
      await access(p, 1);
      return await realpath(p);
    } catch {}
  }
  throw new SetupProblem("找不到可执行的 Codex CLI");
}
async function start(exe: string) {
  if (
    execFileSync(exe, ["--version"], {
      encoding: "utf8",
      timeout: 5000,
      stdio: ["ignore", "pipe", "ignore"],
    }).trim() !== "codex-cli 0.177.4"
  )
    throw new SetupProblem("需要 codex-cli 0.177.4");
  const env = { ...process.env, CODEX_HOME: home };
  for (const k of [
    "CODEX_THREAD_ID",
    "CODEX_INTERNAL_ORIGINATOR_OVERRIDE",
    "CODEX_MANAGED_BY_NPM",
    "CODEX_SANDBOX",
  ])
    Reflect.deleteProperty(env, k);
  const child = spawn(exe, ["app-server", "--stdio"], {
    cwd: home,
    env,
    stdio: ["pipe", "pipe", "ignore"],
    detached: true,
  });
  const events = new EventEmitter();
  let seq = 0,
    closed = false;
  let lastSync = Date.now(),
    failure: string | null = null;
  const pending = new Map<number, (msg: any) => void>();
  function stop() {
    if (closed) return;
    closed = true;
    for (const cb of pending.values()) cb(null);
    if (child.pid)
      try {
        process.kill(-child.pid, "SIGTERM");
      } catch {}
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
        if (!msg) {
          failure = "本机请求中断或超时";
          return fail(new Problem("请求结果未知，请刷新核对，不要重复提交"));
        }
        if (msg.error) {
          const m = String(msg.error.message);
          if (
            method === "thread/read" &&
            /no rollout found|thread not found/i.test(m)
          )
            return ok({ thread: null });
          failure = /active writer/.test(m)
            ? "线程占用"
            : method + " (" + msg.error.code + ")";
          return fail(
            new NativeRejection(
              /active writer/.test(m)
                ? "线程由其他客户端占用"
                : method + " 失败 (" + msg.error.code + ")",
            ),
          );
        }
        lastSync = Date.now();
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
    return {
      threads,
      call,
      stop,
      send,
      events,
      alive: () => !closed,
      metrics: () => ({ pending: pending.size, lastSync, failure }),
    };
  } catch (e) {
    stop();
    throw e;
  }
}

// The HTTP process and authenticated pages survive a native generation change.
// Never queue calls while unavailable or retry a possibly committed operation.
export async function connectNative() {
  const exe = await binary();
  const events = new EventEmitter();
  type Child = Awaited<ReturnType<typeof start>>;
  let child: Child | undefined,
    stopped = false,
    generation = 0,
    attempt = 0;
  function live() {
    if (!child?.alive())
      throw new Problem("app-server 不可用，请检查本机连接状态");
    return child;
  }
  function state() {
    return {
      generation,
      ...child?.metrics(),
      online: !!child?.alive(),
      attempt,
      version: "0.177.4",
    };
  }
  function attach(c: Child) {
    if (stopped) {
      c.stop();
      return;
    }
    if (!c.alive()) throw new Problem("初始化失败");
    child = c;
    generation++;
    attempt = 0;
    for (const type of ["request", "notice"])
      c.events.on(type, (msg) => {
        if (child === c) events.emit(type, msg);
      });
    c.events.once("closed", () => {
      if (child !== c) return;
      child = undefined;
      if (!stopped) {
        events.emit("lost");
        void recover();
      }
    });
    events.emit("ready");
  }
  async function recover() {
    for (const backoff of [1000, 2000, 4000]) {
      if (stopped) return;
      attempt++;
      events.emit("state", state());
      await delay(backoff);
      if (stopped) return;
      try {
        attach(await start(exe));
        return;
      } catch {}
    }
    attempt = -1;
    events.emit("state", state());
  }
  attach(await start(exe));
  return {
    events,
    state,
    call: async (method: string, params: unknown = {}) =>
      live().call(method, params),
    send: (message: unknown) => live().send(message),
    threads: async () => live().threads(),
    stop: () => {
      stopped = true;
      child?.stop();
      events.emit("closed");
    },
  };
}
