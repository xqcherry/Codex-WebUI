export class SideBusy extends Error {}
import { heartbeatMs } from "../../../packages/protocol/src/issues-connection.mts";
import { AppError, createIssue, httpIssue, readIssue } from "./issue.ts";
import {
  isReadOnly,
  recoverRead,
  retryAfter,
  type RecoveryObserver,
} from "./recovery.ts";
import { recovering } from "../../../packages/protocol/src/issues.mts";

export class AccessDenied extends AppError {}
let page = "";
function browserKey() {
  const saved = localStorage.getItem("webui-device");
  if (saved) return saved;
  const id = crypto.randomUUID();
  localStorage.setItem("webui-device", id);
  return id;
}
export function lock() {
  endSession(false);
}

function endSession(uncertain: boolean) {
  sessionStorage.removeItem("factor");
  page = "";
  dispatchEvent(
    new CustomEvent("webui-lock", {
      detail: uncertain ? createIssue("auth.sessionUnconfirmed") : undefined,
    }),
  );
}

// A local lock must still take effect if the request to revoke the session
// is lost. A late failure from an older page must not lock a newly paired one.
export async function logout() {
  const owner = page;
  try {
    await post("logout", {}, AbortSignal.timeout(15000));
    if (owner === page) lock();
  } catch {
    if (owner === page) endSession(true);
  }
}
export async function post(
  path: string,
  body: unknown = {},
  signal?: AbortSignal,
  observe?: RecoveryObserver,
) {
  // Base the retry decision on the exact wire operation, even for objects
  // with getters or custom serialization. Avoid parsing large upload bodies.
  const payload = JSON.stringify(body);
  const read =
    isReadOnly(path, body) &&
    !!payload &&
    isReadOnly(path, JSON.parse(payload));
  const transport =
    read ||
    path === "session" ||
    path === "events" ||
    path === "run-items" ||
    path === "terminal/read";
  const headers = {
    "Content-Type": "application/json",
    "X-Webui": "1",
    "X-Page": page,
    "X-Device": browserKey(),
  };
  async function request() {
    const attempt = read ? AbortSignal.timeout(60000) : undefined;
    const stop =
      attempt && signal
        ? AbortSignal.any([attempt, signal])
        : (attempt ?? signal);
    try {
      const res = await fetch("/api/v1/" + path, {
        method: "POST",
        headers,
        body: payload,
        signal: stop,
      });
      stop?.throwIfAborted();
      if (res.status === 401) {
        if (path !== "session" && headers["X-Page"] === page) lock();
        throw new AccessDenied(
          path === "session" ? "auth.access" : "auth.expired",
          { status: 401 },
        );
      }
      if (!res.ok) {
        const data = await res.json().catch(() => undefined);
        if(path === "side" && res.status === 409 && data?.code === "SIDE_BUSY") throw new SideBusy();
        stop?.throwIfAborted();
        const issue =
          path === "session" && res.status === 429
            ? createIssue("auth.limit")
            : httpIssue(res.status, data);
        const options = {
          status: res.status,
          retryAfter: retryAfter(res.headers.get("Retry-After")),
        };
        // An intermediary can produce an error after the server committed a
        // write. Without an application receipt never present it as a refusal.
        if (
          !transport &&
          (res.status === 408 || res.status >= 500) &&
          (!readIssue(data?.issue) || issue.code === "operation.unrecognized")
        )
          throw new AppError("operation.unknown", options);
        if (
          !transport &&
          (issue.code === "runtime.timeout" || issue.code === "runtime.exited")
        )
          throw new AppError(
            { ...issue, severity: "warning", recovery: "reconcile" },
            options,
          );
        throw new AppError(issue, options);
      }
      if (path === "events") return res.body;
      if (path === "files/download") return await res.blob();
      const data = await res.json();
      stop?.throwIfAborted();
      if (path === "session") {
        page = data.page;
        sessionStorage.setItem("factor", data.factor);
      }
      return data;
    } catch (cause) {
      if (cause instanceof SideBusy || cause instanceof AppError) throw cause;
      // Only the caller can cancel a read. An aborted response without a
      // matching signal can also mean the server already committed a write.
      if (signal?.aborted && signal.reason?.name === "AbortError")
        throw signal.reason;
      const code = !transport
        ? "operation.unknown"
        : stop?.aborted
          ? "connection.timeout"
          : cause instanceof SyntaxError
            ? "connection.invalidResponse"
            : navigator.onLine === false
              ? "connection.offline"
              : "connection.lost";
      throw new AppError(code, { cause });
    }
  }
  return read ? recoverRead(request, signal, observe) : request();
}
export function listen(receive: (type: string, data: any) => void) {
  const controller = new AbortController();
  const owner = page;
  // Preserve sequence checks per frame. Merge only text deltas for the same
  // item between control events, never across a sync, approval or completion.
  const deltas = new Map<string, any>();
  let flushTimer: number | undefined;
  function flush() {
    clearTimeout(flushTimer);
    flushTimer = undefined;
    for (const delta of deltas.values()) receive("delta", delta);
    deltas.clear();
  }
  function deliver(type: string, p: any) {
    if (type !== "delta") {
      flush();
      receive(type, p);
      return;
    }
    if (
      !["text", "aggregatedOutput", "summary"].includes(p?.k) ||
      (p.k === "summary" &&
        (!Number.isSafeInteger(p.summaryIndex) || p.summaryIndex < 0)) ||
      typeof p.delta !== "string"
    )
      return;
    const key = JSON.stringify([
      p.threadId,
      p.turnId,
      p.itemId,
      p.k,
      p.summaryIndex,
      // A page baseline may fall between adjacent deltas.
      p.version,
    ]);
    const existing = deltas.get(key);
    if (existing) existing.delta += p.delta;
    else deltas.set(key, p);
    if (flushTimer === undefined) flushTimer = window.setTimeout(flush, 16);
  }
  let last: { seq: number; generation: string; token: string } | undefined;
  let resume: (() => void) | undefined;
  // The event stream already has cursor-aware backoff. Never wrap it in
  // resource retries. A browser reconnect may wake ordinary backoff, but
  // cannot shorten a server-supplied Retry-After.
  function pause(ms?: number, wakeOnline = true) {
    return new Promise<void>((resolve) => {
      if (controller.signal.aborted) return resolve();
      let timer: number | undefined;
      const finish = () => {
        window.clearTimeout?.(timer);
        window.removeEventListener?.("online", finish);
        resume = undefined;
        resolve();
      };
      resume = finish;
      if (wakeOnline)
        window.addEventListener?.("online", finish, { once: true });
      if (ms !== undefined) timer = window.setTimeout(finish, ms);
    });
  }
  const offline = () => navigator.onLine === false;
  async function connect() {
    let delay = 2000,
      failures = 0;
    while (!controller.signal.aborted) {
      if (offline()) {
        deliver(
          "offline",
          recovering(createIssue("connection.offline"), "reconnect"),
        );
        await pause();
        continue;
      }
      const attempt = new AbortController();
      let serverDelay: number | undefined;
      let replaying = true;
      let stable: number | undefined;
      const resuming = !!last;
      let interruption = createIssue("connection.sync");
      let reader: ReadableStreamDefaultReader<string> | undefined;
      // A socket can remain open across a network loss. Only transport
      // silence matters; a quiet model still receives regular SSE comments.
      const idle = 4 * heartbeatMs;
      let received = Date.now();
      let deadline = setTimeout(checkHeartbeat, idle);
      function checkHeartbeat() {
        const remaining = idle - Math.max(0, Date.now() - received);
        if (remaining > 0) deadline = setTimeout(checkHeartbeat, remaining);
        else {
          interruption = createIssue("connection.timeout");
          attempt.abort(); // Same cursor and backoff loop as a broken stream.
        }
      }
      try {
        const stream: ReadableStream<Uint8Array<ArrayBuffer>> = await post(
          "events",
          { last },
          AbortSignal.any([controller.signal, attempt.signal]),
        );
        reader = stream.pipeThrough(new TextDecoderStream()).getReader();
        let buffer = "";
        while (!controller.signal.aborted) {
          const { done, value } = await reader.read();
          if (done || controller.signal.aborted || attempt.signal.aborted)
            break;
          received = Date.now();
          buffer += value;
          const parts = buffer.split("\n\n");
          buffer = parts.pop()!;
          for (const line of parts) {
            if (!line.startsWith("data: ")) continue;
            const e = JSON.parse(line.slice(6));
            if (e.type === "locked") {
              controller.abort();
              clearTimeout(flushTimer);
              deltas.clear();
              if (owner === page) lock();
              return;
            }
            if (!Number.isSafeInteger(e.seq) || e.seq < 0 || !e.generation)
              throw new AppError("connection.sync");
            if (e.type === "sync" || e.type === "caughtUp") {
              if (!replaying || !e.payload.token)
                throw new AppError("connection.sync");
              if (e.type === "caughtUp") {
                if (
                  !last ||
                  e.generation !== last.generation ||
                  e.payload.token !== last.token
                ) {
                  last = undefined;
                  throw new AppError("connection.sync");
                }
                if (e.seq !== last.seq) throw new AppError("connection.sync");
              }
              // A fresh stream generation proves that the service reset.
              // A successful replay on the same generation does not: keep
              // backing off if that connection repeatedly closes.
              if (last && last.generation !== e.generation) delay = 2000;
              deliver(e.type, e.payload);
              last = {
                seq: e.seq,
                generation: e.generation,
                token: e.payload.token,
              };
              replaying = false;
              failures = 0;
              stable = window.setTimeout(() => {
                delay = 2000;
              }, 30000);
              continue;
            }
            if (!last || e.generation !== last.generation) {
              last = undefined;
              throw new AppError("connection.sync");
            }
            if (e.seq !== last.seq + 1) throw new AppError("connection.sync");
            // Approval state is authoritative only once replay has caught up.
            if (
              !replaying ||
              !["request", "resolved", "state"].includes(e.type)
            )
              deliver(e.type, e.payload);
            last.seq = e.seq;
          }
        }
      } catch (error) {
        // Keep the last complete frame, not the partially decoded tail.
        if (error instanceof AccessDenied) return;
        if (error instanceof AppError) {
          interruption = error.issue;
          serverDelay = error.retryAfter;
          if (error.issue.recovery !== "retryRead") {
            deliver("offline", interruption);
            return;
          }
        }
      } finally {
        clearTimeout(deadline);
        clearTimeout(stable);
        attempt.abort();
        await reader?.cancel().catch(() => {});
      }
      if (controller.signal.aborted) return;
      if (resuming && replaying && ++failures >= 2) {
        last = undefined;
        failures = 0;
      }
      deliver("offline", recovering(interruption, "reconnect"));
      if (serverDelay !== undefined) {
        do {
          await pause(Math.min(serverDelay, 0x7fffffff), false);
          serverDelay -= 0x7fffffff;
        } while (serverDelay > 0 && !controller.signal.aborted);
      } else if (!offline()) {
        await pause(Math.min(30000, delay * (0.9 + Math.random() * 0.2)));
      }
      delay = Math.min(30000, delay * 2);
    }
  }
  void connect();
  return () => {
    resume?.();
    controller.abort();
    clearTimeout(flushTimer);
    deltas.clear();
  };
}

// Keep only the opaque key in the error, never a replayable request body.
export class ReceiptUnknown extends AppError {
  key: string;
  constructor(key: string) {
    super("operation.submissionUnknown");
    this.key = key;
  }
}
export async function lookupReceipt(key: string) {
  try {
    return await post("receipt", { key }, AbortSignal.timeout(15000));
  } catch {
    throw new ReceiptUnknown(key);
  }
}

// Classify only errors from transport, never local file preparation.
export function transportLost(error: unknown) {
  return (
    (error instanceof AppError && error.issue.recovery === "reconcile") ||
    error instanceof TypeError ||
    error instanceof SyntaxError ||
    (error instanceof DOMException &&
      ["TimeoutError", "AbortError"].includes(error.name))
  );
}

// On transport loss ask about the original request key; never repeat a write.
export async function writeAction(
  body: Record<string, unknown>,
  key: string = crypto.randomUUID(),
  checking?: () => void,
) {
  try {
    return await post("action", { ...body, key }, AbortSignal.timeout(120000));
  } catch (error) {
    if (
      !(error instanceof AppError && error.issue.recovery === "reconcile") &&
      !(
        error instanceof DOMException &&
        ["TimeoutError", "AbortError"].includes(error.name)
      )
    )
      throw error;
    checking?.();
    return lookupReceipt(key);
  }
}
