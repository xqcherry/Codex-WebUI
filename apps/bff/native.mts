import { realpath } from "node:fs/promises";
import type { z } from "zod";
import { type NativeCapability } from "../../packages/protocol/src/native-capabilities.mts";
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
import { rpcRejection } from "./network-error.mts";
import {
  Problem,
  NativeTimeout,
  publicIssue,
  legacyMessage,
} from "./problem.mts";
import type { AppIssue } from "../../packages/protocol/src/issues.mts";
export { Problem, NativeRejection, NativeTimeout } from "./problem.mts";
import { WEB_ORIGIN } from "../../packages/protocol/src/origin.mts";
import { localThreads } from "../../packages/protocol/src/local-threads.mts";
import { importedSessionOrigin } from "./session-import-origin.mts";
import type { createWarningJournal } from "./warnings.mts";

export function protocolProblem(field: string) {
  const error = new Problem("runtime.protocol", { detail: field });
  // The method is kept on the server-side error only. A native field
  // may be a user-defined map key: log the correlated classification only.
  publicIssue(error, "rpc");
  return error;
}

type Native = Awaited<ReturnType<typeof connectNative>>;
export function requireCapability(native: Native, key: NativeCapability) {
  const state = native.state();
  if (!state[key]) {
    const issue = state.capabilityIssues?.[key];
    const code =
      issue?.kind === "incompatible"
        ? "runtime.protocol"
        : issue?.kind === "runtime"
          ? "runtime.probe"
          : "runtime.capability";
    throw new Problem(code, { detail: issue?.detail ?? key });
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
    lastIssue: AppIssue | undefined;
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
      if (closed || retiring) return fail(new Problem("runtime.stopped"));
      const id = ++seq;
      const timeout = setTimeout(() => pending.get(id)?.(null), timeoutMs);
      pending.set(id, (msg) => {
        clearTimeout(timeout);
        pending.delete(id);
        if (!msg) {
          const error = new NativeTimeout(
            closed ? "runtime.exited" : "runtime.timeout",
          );
          lastIssue = publicIssue(error, "rpc");
          return fail(error);
        }
        if (msg.error) {
          const error = rpcRejection(method, msg.error);
          if (error.issue.code === "thread.missing")
            return ok({ thread: null });
          lastIssue = publicIssue(error, "rpc");
          return fail(error);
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
        throw new Problem("runtime.pending");
      retiring = true;
      const exit = once(child, "exit", { signal: AbortSignal.timeout(8000) });
      child.stdin.end();
      await exit.catch(() => {
        throw new Problem("runtime.handoffUnknown");
      });
    },
    metrics: () => ({
      pending: pending.size,
      lastSync,
      lastIssue,
      failure: lastIssue ? legacyMessage(lastIssue) : null,
    }),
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
      throw new SetupProblem("runtime.handshake");
    if (info.codexHome !== home) throw new SetupProblem("runtime.homeMismatch");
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
      throw new SetupProblem("runtime.loadedThreads");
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
    throw SetupProblem.wrap(e, version, "runtime.stdio");
  }
}

// The HTTP process and authenticated pages survive a native generation change.
// Never queue calls while unavailable or retry a possibly committed operation.
export async function connectNative(
  proxy = automaticProxy,
  warnings?: ReturnType<typeof createWarningJournal>,
) {
  let fault: AppIssue | undefined;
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
    if (!child?.alive()) throw new Problem("runtime.unavailable");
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
      startupIssue: fault,
      compatibility: child?.alive()
        ? "稳定协议和 stdio 握手通过" +
          (child.versionMismatch ? " · CLI 与 app-server 版本标识不同" : "") +
          (child.version ? "" : " · CLI 版本未知") +
          (child.planMode ? " · Plan 已探测" : "")
        : fault
          ? legacyMessage(fault)
          : null,
    };
  }
  function attach(c: Child) {
    if (stopped) {
      c.stop();
      return;
    }
    if (!c.alive()) throw new Problem("runtime.initialization");
    fault = undefined;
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
        fault = publicIssue(
          e instanceof SetupProblem
            ? e
            : new Problem("runtime.setup", { cause: e }),
          "rpc",
        );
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
        throw new Problem("runtime.busy");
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
