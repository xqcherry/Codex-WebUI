export class AccessDenied extends Error {}
export class PreviewUnavailable extends Error {}
let page = "";
function browserKey() {
  const saved = localStorage.getItem("webui-device");
  if (saved) return saved;
  const id = crypto.randomUUID();
  localStorage.setItem("webui-device", id);
  return id;
}
export function lock() {
  sessionStorage.removeItem("factor");
  page = "";
  dispatchEvent(new Event("webui-lock"));
}
export async function post(
  path: string,
  body: unknown = {},
  signal?: AbortSignal,
) {
  const res = await fetch("/api/v1/" + path, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "X-Webui": "1",
      "X-Page": page,
      "X-Device": browserKey(),
    },
    body: JSON.stringify(body),
    signal,
  });
  // A 5xx may have been generated after the action reached the server.
  if (path === "action" && res.status >= 500) {
    await res.body?.cancel();
    throw new TypeError("提交结果待核对");
  }
  if (res.status === 401) {
    if (path !== "session") lock();
    throw new AccessDenied("访问密钥无效或已过期");
  }
  if (path === "session" && res.status === 429)
    throw Error("重试次数过多，请稍后重试");
  if (!res.ok) {
    const failure = await res.json();
    const message = failure.error || "操作失败";
    if (
      path === "files/preview" &&
      (res.status === 400 || res.status === 409) &&
      failure.retryable !== true
    )
      throw new PreviewUnavailable(message);
    throw Error(message);
  }
  if (path === "events") return res.body;
  if (path === "files/download") return res.blob();
  const data = await res.json();
  if (path === "session") {
    page = data.page;
    sessionStorage.setItem("factor", data.factor);
  }
  return data;
}
export function listen(receive: (type: string, data: any) => void) {
  const controller = new AbortController();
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
    ]);
    const existing = deltas.get(key);
    if (existing) existing.delta += p.delta;
    else deltas.set(key, p);
    if (flushTimer === undefined) flushTimer = window.setTimeout(flush, 16);
  }
  let last: { seq: number; generation: string; token: string } | undefined;
  async function connect() {
    while (!controller.signal.aborted) {
      try {
        const stream: ReadableStream<Uint8Array<ArrayBuffer>> = await post(
          "events",
          { last },
          controller.signal,
        );
        const reader = stream.pipeThrough(new TextDecoderStream()).getReader();
        let replaying = true;
        let buffer = "";
        while (true) {
          const { done, value } = await reader.read();
          if (done) break;
          buffer += value;
          const parts = buffer.split("\n\n");
          buffer = parts.pop()!;
          for (const line of parts)
            if (line.startsWith("data: ")) {
              const e = JSON.parse(line.slice(6));
              if (e.type === "locked") {
                controller.abort();
                clearTimeout(flushTimer);
                deltas.clear();
                lock();
                return;
              }
              if (
                e.type === "caughtUp" &&
                (!last ||
                  e.seq !== last.seq ||
                  e.generation !== last.generation ||
                  e.payload.token !== last.token)
              ) {
                last = undefined;
                await reader.cancel();
                throw Error("重放不完整");
              }
              if (e.type === "sync" || e.type === "caughtUp") {
                last = {
                  seq: e.seq,
                  generation: e.generation,
                  token: e.payload.token,
                };
              } else if (
                !last ||
                e.generation !== last.generation ||
                e.seq !== last.seq + 1
              ) {
                last = undefined;
                await reader.cancel();
                throw Error("重新同步");
              } else last.seq = e.seq;
              // Approval state is authoritative only once replay has caught up.
              if (e.type === "caughtUp" || e.type === "sync") replaying = false;
              if (
                replaying &&
                ["request", "resolved", "state"].includes(e.type)
              )
                continue;
              deliver(e.type, e.payload);
            }
        }
      } catch {}
      if (controller.signal.aborted) return;
      deliver("offline", null);
      await new Promise((r) => setTimeout(r, 2000));
    }
  }
  void connect();
  return () => {
    controller.abort();
    clearTimeout(flushTimer);
    deltas.clear();
  };
}

// Keep only the opaque key in the error, never a replayable request body.
export class ReceiptUnknown extends Error {
  key: string;
  constructor(key: string) {
    super("提交结果未知，请核对原生历史。没有自动重发");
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

// On transport loss ask about the original request key; never repeat a write.
export async function writeAction(
  body: Record<string, unknown>,
  key: string = crypto.randomUUID(),
) {
  try {
    return await post("action", { ...body, key }, AbortSignal.timeout(120000));
  } catch (error) {
    if (!(
      error instanceof TypeError ||
      error instanceof SyntaxError ||
      (error instanceof DOMException &&
        ["TimeoutError", "AbortError"].includes(error.name))
    ))
      throw error;
    return lookupReceipt(key);
  }
}
