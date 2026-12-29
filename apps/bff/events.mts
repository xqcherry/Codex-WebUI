import { heartbeatMs } from "../../packages/protocol/src/issues-connection.mts";
import { PassThrough } from "node:stream";
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import type { access } from "./access.mts";
import { secret } from "./runtime.mts";

const limit = 8 * 1024 * 1024;
const backlog = 16 * 1024 * 1024;
const chunk = 64 * 1024;

// One pump per HTTP response. Only the remainder of the current frame and
// queued frames count towards this subscriber's independent backlog budget.
function subscriber(
  stream: PassThrough,
  detach: () => void,
  disconnect: () => void,
) {
  const queue: Buffer[] = [];
  let bytes = 0,
    offset = 0,
    stopped = false,
    busy = false;
  let timer: NodeJS.Timeout | undefined;
  function stop(locked = false) {
    if (stopped) return;
    stopped = true;
    clearTimeout(timer);
    stream.off("drain", pump);
    detach();
    queue.length = 0;
    if (!stream.destroyed) {
      // Never append a control event to a partial JSON frame.
      stream.end(locked ? '\n\ndata: {"type":"locked"}\n\n' : undefined);
    }
  }
  function stalled() {
    if (stopped) return;
    stop();
    disconnect();
  }
  function pump() {
    clearTimeout(timer);
    while (!stopped && queue.length) {
      const data = queue[0];
      const part = data.subarray(offset, offset + chunk);
      bytes -= part.length;
      offset += part.length;
      if (offset === data.length) {
        queue.shift();
        offset = 0;
      }
      if (!stream.write(part)) {
        stream.once("drain", pump);
        timer = setTimeout(stalled, 30000);
        timer.unref();
        return;
      }
    }
    busy = false;
  }
  function push(data: Buffer) {
    if (stopped) return;
    if (bytes + data.length > backlog || queue.length >= 8192) return stalled();
    queue.push(data);
    bytes += data.length;
    if (!busy) {
      busy = true;
      setImmediate(pump);
    }
  }
  return { push, stop };
}

export function channel(
  app: FastifyInstance,
  session: ReturnType<typeof access>,
  snapshot: () => object,
) {
  const listeners = new Set<ReturnType<typeof subscriber>>();
  const tokens = new WeakMap<object, string>();
  const history: { seq: number; frame: Buffer }[] = [];
  let seq = 0,
    size = 0,
    generation = secret();
  const frame = (type: string, payload: unknown) =>
    Buffer.from(
      "data: " + JSON.stringify({ generation, seq, type, payload }) + "\n\n",
    );
  function emit(type: string, payload: unknown) {
    seq++;
    const data = frame(type, payload);
    size += data.length;
    history.push({ seq, frame: data });
    while (history.length > 2000 || size > limit)
      size -= history.shift()!.frame.length;
    for (const client of listeners) client.push(data);
  }
  function reset() {
    generation = secret();
    seq = size = history.length = 0;
    for (const client of listeners) client.stop();
  }
  const heartbeat = setInterval(() => {
    for (const client of listeners) client.push(Buffer.from(": ping\n\n"));
  }, heartbeatMs);
  heartbeat.unref();
  app.addHook("onClose", async () => clearInterval(heartbeat));
  app.post("/api/v1/events", async (r, res) => {
    const last = z
      .strictObject({
        generation: z.string(),
        seq: z.number().int().nonnegative(),
        token: z.string(),
      })
      .optional()
      .parse((r.body as any)?.last);
    const s = session(r),
      stream = new PassThrough();
    const client = subscriber(
      stream,
      () => {
        listeners.delete(client);
        s.close.delete(lock);
        res.raw.off("close", close);
      },
      () => res.raw.destroy(),
    );
    const lock = () => client.stop(true);
    const close = () => client.stop();
    s.close.add(lock);
    res.raw.once("close", close);
    stream.once("close", close);
    listeners.add(client);
    if (!tokens.has(s)) tokens.set(s, secret());
    const token = tokens.get(s);
    // No await until the boundary and its authoritative state are queued.
    if (
      last &&
      last.token === token &&
      last.generation === generation &&
      last.seq <= seq &&
      last.seq >= (history[0]?.seq ?? seq + 1) - 1
    ) {
      for (const item of history)
        if (item.seq > last.seq) client.push(item.frame);
      const { requests, state } = snapshot() as any;
      client.push(frame("caughtUp", { token, requests, state }));
    } else client.push(frame("sync", { token, ...snapshot() }));
    return res.type("text/event-stream").send(stream);
  });
  return { emit, reset };
}
