import { realpath } from "node:fs/promises";
import type { z } from "zod";
import {
  capabilityReasons,
  type NativeCapability,
} from "../../packages/protocol/src/native-capabilities.mts";
import { capabilityState } from "./capability-schema.mts";
import { configCapabilities } from "./config-capabilities.mts";
import { codexLauncher, probe, SetupProblem } from "./compat.mts";
export { SetupProblem };
import { setTimeout as delay } from "node:timers/promises";
import { spawn } from "node:child_process";
import { createInterface } from "node:readline";
import { EventEmitter, once } from "node:events";
import { home } from "./runtime.mts";
import {
  automaticProxy,
  proxyEnvironment,
  type ProxyMode,
} from "./desktop-proxy.mts";
import { networkIssue } from "./network-error.mts";
import { WEB_ORIGIN } from "../../packages/protocol/src/origin.mts";
import { localThreads } from "../../packages/protocol/src/local-threads.mts";
import { importedSessionOrigin } from "./session-import-origin.mts";
import type { createWarningJournal } from "./warnings.mts";
export class Problem extends Error {}

export class NativeRejection extends Problem {
  readonly configError?: "configVersionConflict" | "configValidationError";
  constructor(message: string, code?: unknown) {
    super(message);
    if (code === "configVersionConflict" || code === "configValidationError")
      this.configError = code;
  }
}
export class NativeTimeout extends Problem {}

export function protocolProblem(field: string) {
  const error = new Problem(capabilityReasons.incompatible + " · " + field);
  // Keep the method/field even if an uncertain mutation has to return a
  // more conservative message to the caller. Never log the native payload.
  console.warn(error.message);
  return error;
}

type Native = Awaited<ReturnType<typeof connectNative>>;
export function requireCapability(native: Native, key: NativeCapability) {
  const state = native.state();
  if (!state[key]) {
    const issue = state.capabilityIssues?.[key];
    const reason = capabilityReasons[issue?.kind ?? "missing"];
    throw new Problem(reason + " · " + (issue?.detail ?? key));
  }
  return state.generation;
}

// Native output is not user input. Report a contract failure (not a 400)
// without forwarding raw values, paths, credentials or process output.
export function nativeResult<T>(
  method: string,
  schema: z.ZodType<T>,
  result: unknown,
): T {
  const parsed = schema.safeParse(result);
  if (!parsed.success) {
    const field = parsed.error.issues[0].path.filter((v) =>
      /^\w{1,64}$/.test(String(v)),
    );
    throw protocolProblem([method, ...field].join("."));
  }
  return parsed.data;
}

type Observe = (packet: { method?: unknown; params?: unknown }) => void;

function stdio(
  exe: string,
  env: NodeJS.ProcessEnv,
  cwd: string,
  observeWarning?: Observe,
) {
  const child = spawn(exe, ["app-server", "--stdio"], {
    cwd,
    env,
    stdio: ["pipe", "pipe", "ignore"],
    detached: true,
  });
  const exited = new Promise<void>((resolve) =>
    child.once("close", () => resolve()),
  );
  const events = new EventEmitter();
  let seq = 0,
    closed = false,
    retiring = false;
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
    if (!closed && !retiring) child.stdin.write(JSON.stringify(msg) + "\n");
  }
  function call(
    method: string,
    params: unknown = {},
    timeoutMs = 45000,
  ): Promise<any> {
    return new Promise((ok, fail) => {
      if (closed || retiring) return fail(new Problem("本机服务已停止"));
      const id = ++seq;
      const timeout = setTimeout(() => pending.get(id)?.(null), timeoutMs);
      pending.set(id, (msg) => {
        clearTimeout(timeout);
        pending.delete(id);
        if (!msg) {
          failure = "本机请求中断或超时";
          return fail(
            new NativeTimeout("请求结果未知，请刷新核对，不要重复提交"),
          );
        }
        if (msg.error) {
          const configError =
            method === "config/batchWrite"
              ? msg.error.data?.config_write_error_code
              : undefined;
          if (configError === "configVersionConflict") {
            failure = "config/batchWrite · expectedVersion";
            return fail(
              new NativeRejection("配置已变化，请重新读取后确认", configError),
            );
          }
          const m = String(msg.error.message);
          if (
            method === "thread/read" &&
            /no rollout found|thread not found/i.test(m)
          )
            return ok({ thread: null });
          failure = /active writer/.test(m)
            ? "线程占用"
            : method + " (" + msg.error.code + ")";
          // Do not return the native message: it includes the configured path.
          const instructionsUnreadable =
            msg.error.code === -32603 &&
            /(?:^|: )failed to read model instructions file /i.test(m);
          return fail(
            new NativeRejection(
              /active writer/.test(m)
                ? "线程由其他客户端占用"
                : instructionsUnreadable
                  ? "Codex 无法读取模型指令文件，请检查当前实例 config.toml 中的 model_instructions_file"
                  : (networkIssue(msg.error.data ?? msg.error)?.message ??
                    method + " 失败 (" + msg.error.code + ")"),
              configError,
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
    } else {
      observeWarning?.(msg);
      events.emit("notice", msg);
    }
  });
  return {
    async close() {
      stop();
      const force = setTimeout(() => {
        if (child.pid && child.exitCode === null && !child.signalCode) {
          try {
            process.kill(-child.pid, "SIGKILL");
          } catch {}
        }
      }, 1000).unref();
      await exited;
      clearTimeout(force);
    },
    call,
    stop,
    send,
    events,
    alive: () => !closed && !retiring,
    retiring: () => retiring,
    canRetire: () => !closed && !retiring && !pending.size,
    // A successful unsubscribe does not imply that Codex released its writer.
    // Close only our idle stdio session, then use the normal reconnect path.
    async retire() {
      if (closed || retiring || pending.size)
        throw new Problem("本机仍有请求，请稍后重试");
      retiring = true;
      const exit = once(child, "exit", { signal: AbortSignal.timeout(8000) });
      child.stdin.end();
      await exit.catch(() => {
        throw new Problem("尚未确认写入已释放，请核对本机连接状态");
      });
    },
    metrics: () => ({ pending: pending.size, lastSync, failure }),
  };
}

async function start(proxy: ProxyMode, observeWarning?: Observe) {
  const exe = await realpath(await codexLauncher());
  const env = { ...process.env, CODEX_HOME: home };
  for (const k of [
    "CODEX_THREAD_ID",
    "CODEX_INTERNAL_ORIGINATOR_OVERRIDE",
    "CODEX_MANAGED_BY_NPM",
    "CODEX_MANAGED_PACKAGE_ROOT",
    "CODEX_MANAGED_BY_BUN",
    "CODEX_SANDBOX",
  ])
    Reflect.deleteProperty(env, k);
  const protocol = await probe(exe, env);
  const {
    projectImport,
    threadDeletion,
    version,
    compact,
    review,
    goals,
    serviceTiers,
    experimentalFeatures,
    temporarySide,
    backgroundTerminals,
    subagents,
    chatContext,
    collaborationModes,
    nativeQueue,
    planApproval,
    forkAtTurn,
    mcpInventory,
  } = protocol;
  const route = await proxyEnvironment(env, proxy);
  const client = stdio(exe, route.env, home, observeWarning);
  const { call, send, stop } = client;
  try {
    const capabilities = protocol.experimentalApi
      ? { experimentalApi: true }
      : undefined;
    const info = await call(
      "initialize",
      {
        capabilities,
        clientInfo: { name: WEB_ORIGIN, version: "1.5.1" },
      },
      10000,
    );
    const agent =
      typeof info?.userAgent === "string" ? info.userAgent.split(" ")[0] : "";
    if (
      info?.platformOs !== "linux" ||
      !agent.startsWith(WEB_ORIGIN + "/") ||
      agent.length <= WEB_ORIGIN.length + 1
    )
      throw new SetupProblem("app-server 握手标识或平台不匹配");
    if (info.codexHome !== home)
      throw new SetupProblem("app-server 返回的 CODEX_HOME 不匹配");
    send({ method: "initialized" });
    const features =
      goals || serviceTiers
        ? await call("experimentalFeature/list", { limit: 200 }, 5000)
            .then((r) =>
              Array.isArray(r?.data)
                ? new Map<string, boolean>(
                    r.data.map((v: { name: string; enabled: boolean }) => [
                      v.name,
                      v.enabled,
                    ]),
                  )
                : null,
            )
            .catch(() => null)
        : null;
    const modes = collaborationModes
      ? await call("collaborationMode/list", {}, 5000)
          .then((r) => r?.data)
          .catch(() => null)
      : null;
    const planMode =
      Array.isArray(modes) &&
      ["default", "plan"].every((name) => modes.some((m) => m?.mode === name));
    const attestImport = projectImport
      ? importedSessionOrigin(() =>
          call("externalAgentConfig/import/readHistories", {}),
        )
      : undefined;
    const threads = () =>
      localThreads(home, info.codexHome, {
        read: async (threadId) =>
          (await call("thread/read", { threadId })).thread,
        list: (params) => call("thread/list", params),
        attestImport,
      });
    await threads();
    const loaded = await call("thread/loaded/list", { limit: 1 }, 5000);
    if (
      !Array.isArray(loaded?.data) ||
      !loaded.data.every((v: unknown) => typeof v === "string") ||
      !(loaded.nextCursor === null || typeof loaded.nextCursor === "string")
    )
      throw new SetupProblem("thread/loaded/list 响应不兼容");
    const negotiated = await configCapabilities(
      protocol.capabilityIssues,
      call,
      home,
      (folder) =>
        stdio(
          exe,
          {
            PATH: process.env.PATH,
            LANG: "C.UTF-8",
            HOME: folder,
            CODEX_HOME: folder,
          },
          folder,
        ),
      capabilities,
    );
    return {
      ...client,
      capabilities: negotiated,
      projectImport,
      threadDeletion,
      version,
      versionMismatch: version && agent !== WEB_ORIGIN + "/" + version,
      proxySource: route.source,
      chatContext,
      planMode,
      compact,
      review,
      goals: goals && features?.get("goals") !== false,
      serviceTiers,
      experimentalFeatures,
      backgroundTerminals,
      subagents,
      planApproval: planMode && planApproval,
      forkAtTurn,
      mcpInventory,
      fastMode: serviceTiers && features?.get("fast_mode") !== false,
      nativeQueue,
      temporarySide,
      threads,
    };
  } catch (e) {
    stop();
    throw new SetupProblem(
      "Codex CLI " +
        (version ?? "?") +
        " · " +
        (e instanceof SetupProblem
          ? e.message
          : "app-server stdio 握手或只读探测失败"),
    );
  }
}

// The HTTP process and authenticated pages survive a native generation change.
// Never queue calls while unavailable or retry a possibly committed operation.
export async function connectNative(
  proxy = automaticProxy,
  warnings?: ReturnType<typeof createWarningJournal>,
) {
  let fault: string | null = null;
  const events = new EventEmitter();
  type Child = Awaited<ReturnType<typeof start>>;
  let child: Child | undefined,
    stopped = false,
    generation = 0,
    attempt = 0,
    handoffGeneration = 0;
  function launch() {
    const nextGeneration = generation + 1;
    return start(proxy, (packet) => warnings?.observe(packet, nextGeneration));
  }
  function live() {
    if (!child?.alive())
      throw new Problem("app-server 不可用，请检查本机连接状态");
    return child;
  }
  function state() {
    return {
      generation,
      handoffGeneration,
      ...child?.metrics(),
      online: !!child?.alive(),
      attempt,
      version: child?.version,
      proxySource: child?.alive() ? child.proxySource : undefined,
      ...(child?.alive() ? child.capabilities : capabilityState()),
      chatContext: !!child?.chatContext,
      planMode: !!child?.planMode,
      nativeQueue: !!child?.nativeQueue,
      temporarySide: !!child?.temporarySide,
      projectImport: !!child?.projectImport,
      threadDeletion: !!child?.threadDeletion,
      compact: !!child?.compact,
      review: !!child?.review,
      goals: !!child?.goals,
      serviceTiers: !!child?.serviceTiers,
      experimentalFeatures: !!child?.experimentalFeatures,
      backgroundTerminals: !!child?.backgroundTerminals,
      subagents: !!child?.subagents,
      planApproval: !!child?.planApproval,
      forkAtTurn: !!child?.forkAtTurn,
      mcpInventory: !!child?.mcpInventory,
      fastMode: !!child?.fastMode,
      compatibility: child?.alive()
        ? "稳定协议和 stdio 握手通过" +
          (child.versionMismatch ? " · CLI 与 app-server 版本标识不同" : "") +
          (child.version ? "" : " · CLI 版本未知") +
          (child.planMode ? " · Plan 已探测" : "")
        : fault,
    };
  }
  function attach(c: Child) {
    if (stopped) {
      c.stop();
      return;
    }
    if (!c.alive()) throw new Problem("初始化失败");
    fault = null;
    child = c;
    generation++;
    attempt = 0;
    for (const type of ["request", "notice"])
      c.events.on(type, (msg) => {
        if (child === c) events.emit(type, msg);
      });
    c.events.once("closed", () => {
      if (child !== c) return;
      if (c.retiring()) handoffGeneration = generation + 1;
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
        attach(await launch());
        return;
      } catch (e) {
        fault = e instanceof SetupProblem ? e.message : "本机握手失败";
      }
    }
    attempt = -1;
    events.emit("state", state());
  }
  attach(await launch());
  return {
    events,
    state,
    call: async (method: string, params: unknown = {}, timeoutMs?: number) =>
      live().call(method, params, timeoutMs),
    send: (message: unknown) => live().send(message),
    threads: async () => live().threads(),
    proxyMode: () => proxy,
    async applyProxy(next: ProxyMode) {
      if (stopped || (child ? !child.canRetire() : attempt !== -1))
        throw new Problem("当前正在处理本机请求");
      if (!child) {
        proxy = next;
        attempt = 0;
        void recover();
        return;
      }
      const previous = proxy;
      proxy = next;
      const closing = child.retire();
      events.emit("state", state());
      try {
        await closing;
      } catch (error) {
        proxy = previous;
        throw error;
      }
    },
    retire: () => {
      const closing = live().retire();
      events.emit("state", state());
      return closing;
    },
    stop: () => {
      stopped = true;
      child?.stop();
      events.emit("closed");
    },
  };
}
