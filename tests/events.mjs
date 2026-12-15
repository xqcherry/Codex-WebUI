// Exercise the real HTTP stream and teardown with synthetic, already-paired sessions.
import Fastify from "fastify";
import test from "node:test";
import assert from "node:assert/strict";
import { setTimeout as wait } from "node:timers/promises";
import { mkdtemp, rm } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";

import { watch } from "./stream.mjs";

test("SSE replay, token isolation, bounded window, native reset and subscriber cleanup", async (t) => {
  process.env.CODEX_HOME = await mkdtemp(join(tmpdir(), "webui-events-"));
  const app = Fastify();
  const { channel } = await import("../apps/bff/events.mts");
  const sessions = { a: { close: new Set() }, b: { close: new Set() } };
  const { emit, reset } = channel(
    app,
    (r) => sessions[r.headers["x-test-session"]],
    () => ({ runs: [], requests: [], state: { online: true } }),
  );
  t.after(async () => {
    reset();
    await app.close();
    await rm(process.env.CODEX_HOME, { recursive: true, force: true });
  });
  const url = await app.listen({ host: "127.0.0.1", port: 0 });
  const a = await watch(url);
  const initial = await a.read();
  assert.equal(initial.type, "sync");
  const {
    seq,
    generation,
    payload: { token },
  } = initial;
  const last = { seq, generation, token };
  await a.cancel();
  emit("delta", "first");
  emit("delta", "second");
  const recovered = await watch(url, last);
  for (const [n, value] of ["first", "second"].entries()) {
    const frame = await recovered.read();
    assert.equal(frame.seq, seq + n + 1);
    assert.equal(frame.payload, value);
  }
  assert.equal((await recovered.read()).type, "caughtUp");
  const b = await watch(url, last, "b");
  const other = await b.read();
  assert.equal(other.type, "sync");
  assert.notEqual(other.payload.token, token);
  for (const close of sessions.b.close) close();
  assert.equal((await b.read()).type, "locked");
  assert.equal(await b.read(), null);
  await recovered.cancel();
  for (let i = 0; i < 30; i++) {
    const c = await watch(url);
    assert.equal((await c.read()).type, "sync");
    await c.cancel();
  }
  for (let i = 0; i < 50 && sessions.a.close.size; i++) await wait(10);
  assert.equal(sessions.a.close.size, 0);
  assert.equal(sessions.b.close.size, 0);
  for (let i = 0; i < 2001; i++) emit("delta", i);
  const old = await watch(url, last);
  const snapshot = await old.read();
  assert.equal(snapshot.type, "sync");
  assert.equal(snapshot.seq, 2003);
  reset();
  assert.equal(await old.read(), null);
  const fresh = await watch(url, { ...last, seq: snapshot.seq });
  const current = await fresh.read();
  assert.notEqual(current.generation, generation);
  assert.equal(current.type, "sync");
  assert.equal(current.seq, 0);
  await fresh.cancel();
});
