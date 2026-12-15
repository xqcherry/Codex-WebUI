// Fastify injection and a disposable real control socket. Never use the daily profile.
import assert from "node:assert/strict";
import test from "node:test";
import { once } from "node:events";
import { connect } from "node:net";
import { mkdtemp, rm } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import Fastify from "fastify";

test("pairing, cross-instance isolation, page recovery and expiry", async (t) => {
  const home = await mkdtemp(join(tmpdir(), "webui-access-"));
  process.env.CODEX_HOME = home;
  t.after(() => rm(home, { recursive: true, force: true }));
  const { access } = await import("../apps/bff/access.mts");
  const { control, socket } = await import("../apps/bff/runtime.mts");
  const origin = "http://127.0.0.1:53111";
  const app = Fastify();
  const session = access(app, origin);
  let closed = 0;
  app.post("/api/v1/events", async (r) => {
    session(r).close.add(() => closed++);
    return {};
  });
  const srv = control(origin);
  t.after(async () => {
    srv.close();
    await app.close();
  });
  await once(srv, "listening");
  async function ticket() {
    const c = connect(socket);
    let data = "";
    for await (const chunk of c) data += chunk.toString();
    assert.equal(data.split("\n")[0], origin);
    return data.trim().split("：")[1];
  }
  const headers = {
    host: origin.slice(7),
    origin,
    "sec-fetch-site": "same-origin",
    "x-webui": "1",
    "content-type": "application/json",
  };
  const post = (name, payload = {}, extra = {}) =>
    app.inject({
      method: "POST",
      url: "/api/v1/" + name,
      headers: { ...headers, ...extra },
      payload,
    });
  const pair = async () => {
    const code = await ticket();
    const res = await post("session", { code });
    assert.equal(res.statusCode, 200);
    assert.equal(res.headers["cache-control"], "no-store");
    assert.match(res.headers["set-cookie"], /HttpOnly/);
    assert.match(res.headers["set-cookie"], /SameSite=Strict/);
    const { factor, page } = res.json();
    return {
      code,
      factor,
      auth: { cookie: res.headers["set-cookie"].split(";")[0], "x-page": page },
    };
  };
  // Only the test worker's wall clock is controlled, not the service or load tests.
  t.mock.timers.enable({ apis: ["Date"], now: Date.now() });
  const advance = (ms) => t.mock.timers.tick(ms);
  assert.equal((await post("events")).statusCode, 401);
  const old = await ticket();
  const a = await pair();
  const b = await pair();
  for (const code of [old, a.code, b.code])
    assert.equal((await post("session", { code })).statusCode, 401);
  const { auth } = a;
  for (const invalid of [
    { host: "127.0.0.1:53112" },
    { origin: "http://127.0.0.1:53112" },
    { origin: "null" },
    { "sec-fetch-site": "cross-site" },
    { "x-webui": "0" },
    { "x-forwarded-host": "localhost" },
    { "content-type": "text/plain" },
  ])
    assert.equal(
      (await post("events", {}, { ...auth, ...invalid })).statusCode,
      403,
    );
  for (const invalid of [
    { cookie: auth.cookie },
    { "x-page": auth["x-page"] },
    { ...b.auth, "x-page": auth["x-page"] },
  ])
    assert.equal((await post("events", {}, invalid)).statusCode, 401);
  assert.equal(
    (await post("session", { factor: a.factor }, b.auth)).statusCode,
    401,
  );
  const refreshed = await post(
    "session",
    { factor: a.factor },
    { cookie: auth.cookie },
  );
  assert.equal(refreshed.statusCode, 200);
  const second = { cookie: auth.cookie, "x-page": refreshed.json().page };
  assert.notEqual(auth["x-page"], second["x-page"]);
  for (const tab of [auth, second])
    assert.equal((await post("events", {}, tab)).statusCode, 200);
  assert.equal((await post("logout", {}, second)).statusCode, 200);
  assert.equal(closed, 2);
  for (const tab of [auth, second])
    assert.equal((await post("events", {}, tab)).statusCode, 401);
  assert.equal(
    (await post("session", { factor: a.factor }, auth)).statusCode,
    401,
  );
  const expired = await ticket();
  advance(60001);
  assert.equal((await post("session", { code: expired })).statusCode, 401);
  advance(28 * 60000);
  assert.equal((await post("events", {}, b.auth)).statusCode, 200);
  advance(60000);
  assert.equal((await post("activity", {}, b.auth)).statusCode, 401);
  const c = await pair();
  for (let i = 1; i <= 36; i++) {
    advance(20 * 60000);
    assert.equal(
      (await post("activity", {}, c.auth)).statusCode,
      i === 36 ? 401 : 200,
    );
  }
});
