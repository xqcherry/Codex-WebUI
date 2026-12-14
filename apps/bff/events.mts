import { PassThrough } from "node:stream";
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import type { access } from "./access.mts";
import { secret } from "./runtime.mts";

const limit = 8 * 1024 * 1024;
export function channel(
  app: FastifyInstance,
  session: ReturnType<typeof access>,
  snapshot: () => object,
) {
  const listeners = new Set<PassThrough>();
  const tokens = new WeakMap<object, string>();
  const history: { seq: number; frame: string; bytes: number }[] = [];
  let seq = 0,
    size = 0,
    generation = secret();
  const frame = (type: string, payload: unknown) =>
    "data: " + JSON.stringify({ generation, seq, type, payload }) + "\n\n";
  function write(stream: PassThrough, data: string) {
    if (!stream.write(data) && stream.writableLength > limit) stream.destroy();
  }
  function emit(type: string, payload: unknown) {
    seq++;
    const data = frame(type, payload);
    const bytes = Buffer.byteLength(data);
    size += bytes;
    history.push({ seq, frame: data, bytes });
    while (history.length > 2000 || size > limit)
      size -= history.shift()!.bytes;
    for (const stream of listeners) write(stream, data);
  }
  function reset() {
    generation = secret();
    seq = 0;
    size = 0;
    history.length = 0;
    for (const stream of listeners) stream.end();
    listeners.clear();
  }
  const heartbeat = setInterval(() => {
    for (const stream of listeners) write(stream, ": ping\n\n");
  }, 15000);
  heartbeat.unref();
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
    const end = () => {
      if (!stream.destroyed && !stream.writableEnded)
        stream.end('data: {"type":"locked"}\n\n');
      listeners.delete(stream);
      s.close.delete(end);
    };
    s.close.add(end);
    res.raw.once("close", end);
    listeners.add(stream);
    if (!tokens.has(s)) tokens.set(s, secret());
    const token = tokens.get(s);
    if (
      last &&
      last.token === token &&
      last.generation === generation &&
      last.seq <= seq &&
      last.seq >= (history[0]?.seq ?? seq + 1) - 1
    ) {
      for (const item of history)
        if (item.seq > last.seq) stream.write(item.frame);
      stream.write(frame("caughtUp", { token, ...snapshotApprovals() }));
    } else stream.write(frame("sync", { token, ...snapshot() }));
    return res.type("text/event-stream").send(stream);
  });
  function snapshotApprovals() {
    const { requests, state } = snapshot() as any;
    return { requests, state };
  }
  return { emit, reset };
}
