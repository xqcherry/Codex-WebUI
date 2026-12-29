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

test("a paused HTTP reader cannot starve a draining subscriber", async (t) => {
  const app = Fastify();
  const { channel } = await import("../apps/bff/events.mts");
  const owner = { close: new Set() };
  const { emit, reset } = channel(
    app,
    () => owner,
    () => ({ requests: [], runs: [] }),
  );
  t.after(async () => {
    reset();
    await app.close();
  });
  const url = await app.listen({ host: "127.0.0.1", port: 0 });
  const slow = await watch(url);
  await slow.read();
  const fast = await watch(url);
  const {
    generation,
    seq,
    payload: { token },
  } = await fast.read();
  const payload = "x".repeat(256 * 1024);
  for (let i = 1; i <= 112; i++) {
    emit("chunk", payload);
    const frame = await fast.read();
    assert.equal(frame.seq, i);
    assert.equal(frame.payload.length, payload.length);
  }
  assert.equal(owner.close.size, 1);
  await slow.cancel().catch(() => {});
  const fresh = await watch(url, { generation, seq, token });
  assert.equal((await fresh.read()).type, "sync");
  await fresh.cancel();
  await fast.cancel();
});

test("client retains complete frames and only abandons two failed replays", async (t) => {
  const { listen } = await import("../apps/web/src/api.ts");
  const attempts = [],
    delays = [],
    received = [];
  const cursor = { generation: "g", token: "t" };
  const frame = (seq, type, payload = {}) =>
    "data: " + JSON.stringify({ generation: "g", seq, type, payload }) + "\n\n";
  const replies = [
    frame(0, "sync", { token: "t" }) + frame(1, "refresh") + 'data: {"seq":',
    frame(2, "refresh") + frame(3, "request") + frame(5, "refresh"),
    frame(4, "caughtUp", { token: "t" }),
    frame(9, "sync", { token: "new" }),
  ];
  const saved = Object.getOwnPropertyDescriptor(globalThis, "localStorage");
  Object.defineProperty(globalThis, "localStorage", {
    configurable: true,
    value: { getItem: () => "device" },
  });
  globalThis.window = {
    setTimeout(fn, ms) {
      if (ms >= 30000) return;
      delays.push(ms);
      queueMicrotask(fn);
    },
  };
  t.after(() => {
    delete globalThis.window;
    if (saved) Object.defineProperty(globalThis, "localStorage", saved);
    else delete globalThis.localStorage;
  });
  t.mock.method(globalThis, "fetch", async (_, options) => {
    attempts.push(JSON.parse(options.body));
    return new Response(replies.shift());
  });
  await new Promise((resolve) => {
    const stop = listen((type, p) => {
      received.push(type);
      if (p?.token === "new") {
        stop();
        resolve();
      }
    });
  });
  assert.deepEqual(attempts, [
    {},
    { last: { ...cursor, seq: 1 } },
    { last: { ...cursor, seq: 3 } },
    {},
  ]);
  assert(!received.includes("request"));
  assert.equal(received.filter((type) => type === "refresh").length, 2);
  assert.equal(delays.length, 3);
  delays.forEach((ms, i) => assert(Math.abs(ms / (2000 * 2 ** i) - 1) < 0.11));
});

test("the event stream pauses offline, honors Retry-After, and stops on terminal failure", async (t) => {
  const { listen } = await import("../apps/web/src/api.ts");
  function replace(object, key, value) {
    const before = Object.getOwnPropertyDescriptor(object, key);
    Object.defineProperty(object, key, {
      configurable: true,
      writable: true,
      value,
    });
    t.after(() =>
      before ? Object.defineProperty(object, key, before) : delete object[key],
    );
  }
  replace(globalThis, "localStorage", { getItem: () => "device" });
  replace(navigator, "onLine", false);
  const delays = [];
  const target = new EventTarget();
  target.setTimeout = (callback, ms) => delays.push({ callback, ms });
  replace(globalThis, "window", target);
  let calls = 0;
  t.mock.method(globalThis, "fetch", async () => {
    calls++;
    if (calls === 1)
      return Response.json(
        {},
        { status: 503, headers: { "Retry-After": "7" } },
      );
    return Response.json({}, { status: 403 });
  });
  const issues = [];
  const stop = listen((type, payload) =>
    issues.push([type, payload.code, payload.severity]),
  );
  t.after(stop);
  assert.equal(calls, 0);
  navigator.onLine = true;
  window.dispatchEvent(new Event("online"));
  await wait(0);
  assert.equal(calls, 1);
  assert.deepEqual(
    delays.map((d) => d.ms),
    [7000],
  );
  window.dispatchEvent(new Event("online"));
  await wait(0);
  assert.equal(calls, 1);
  delays.shift().callback();
  await wait(0);
  assert.equal(calls, 2);
  assert.equal(delays.length, 0);
  assert.deepEqual(issues, [
    ["offline", "connection.offline", "info"],
    ["offline", "connection.unavailable", "info"],
    ["offline", "operation.denied", "error"],
  ]);
});

function streamClock(t) {
  t.mock.timers.enable({ apis: ["Date", "setTimeout"], now: Date.now() });
  const device = Object.getOwnPropertyDescriptor(globalThis, "localStorage");
  const window = Object.getOwnPropertyDescriptor(globalThis, "window");
  Object.defineProperty(globalThis, "localStorage", {
    configurable: true,
    value: { getItem: () => "device" },
  });
  const timers = new EventTarget();
  const delays = [];
  timers.setTimeout = (fn, ms) => {
    if (ms < 30000) delays.push(ms);
    return setTimeout(fn, ms);
  };
  timers.clearTimeout = clearTimeout;
  Object.defineProperty(globalThis, "window", {
    configurable: true,
    value: timers,
  });
  t.after(() => {
    if (device) Object.defineProperty(globalThis, "localStorage", device);
    else delete globalThis.localStorage;
    if (window) Object.defineProperty(globalThis, "window", window);
    else delete globalThis.window;
  });
  return {
    delays,
    async tick(ms) {
      t.mock.timers.tick(ms);
      await wait(0);
    },
  };
}

function handshake(generation, type = "sync") {
  return (
    "data: " +
    JSON.stringify({ generation, seq: 0, type, payload: { token: "t" } }) +
    "\n\n"
  );
}

test("transport backoff survives rapid flaps but not a fresh stream generation", async (t) => {
  const { listen } = await import("../apps/web/src/api.ts");
  const { delays, tick } = streamClock(t);
  const replies = [handshake("a"), handshake("a", "caughtUp"), handshake("b")];
  const calls = t.mock.method(globalThis, "fetch", async () =>
    replies.length
      ? new Response(replies.shift())
      : Response.json({}, { status: 403 }),
  );
  const stop = listen(() => {});
  t.after(stop);
  await tick(0);
  await tick(2300);
  await tick(4500);
  assert.equal(delays.length, 3);
  for (const [i, delay] of [2000, 4000, 2000].entries())
    assert(
      Math.abs(delays[i] / delay - 1) < 0.11,
      "delay " + i + " " + delays[i],
    );
  await tick(2300);
  assert.equal(calls.mock.callCount(), 4);
});

test("heartbeats distinguish a quiet model from a silent socket and retain the cursor", async (t) => {
  const { listen } = await import("../apps/web/src/api.ts");
  const { tick } = streamClock(t);
  const attempts = [],
    issues = [];
  let ping, stopped;
  t.mock.method(globalThis, "fetch", async (_, { body, signal }) => {
    attempts.push(JSON.parse(body));
    if (attempts.length > 1) return Response.json({}, { status: 403 });
    stopped = signal;
    return new Response(
      new ReadableStream({
        start(controller) {
          const write = (s) => controller.enqueue(new TextEncoder().encode(s));
          write(handshake("a"));
          ping = () => write(": ping\n\n");
          signal.addEventListener("abort", () =>
            controller.error(signal.reason),
          );
        },
      }),
    );
  });
  const stop = listen((type, p) => {
    if (type === "offline") issues.push(p.code);
  });
  t.after(stop);
  await tick(0);
  await tick(55000);
  ping();
  await tick(0);
  await tick(55000);
  assert(!stopped.aborted);
  assert.deepEqual(issues, []);
  await tick(5000);
  assert(stopped.aborted);
  assert.deepEqual(issues, ["connection.timeout"]);
  await tick(2300);
  assert.deepEqual(attempts, [
    {},
    { last: { seq: 0, generation: "a", token: "t" } },
  ]);
  assert.deepEqual(issues, ["connection.timeout", "operation.denied"]);
});
