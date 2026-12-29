import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import test from "node:test";
import Fastify from "fastify";
import { login } from "../apps/bff/login.mts";
import { handleProblem } from "../apps/bff/problem.mts";

test("account logout serializes login, requires confirmation and fails without native readback", async () => {
  const app = Fastify();
  app.setErrorHandler(handleProblem);
  const calls = [],
    readStarted = Promise.withResolvers(),
    readResult = Promise.withResolvers();
  const state = { generation: "fixture" };
  const native = {
    events: new EventEmitter(),
    state: () => state,
    async call(method, params) {
      calls.push([method, params]);
      if (method === "account/logout") return {};
      readStarted.resolve();
      return readResult.promise;
    },
  };
  let locked = false;
  const accountBusy = login(
    app,
    native,
    () => ({}),
    () => {
      assert.equal(locked, false);
      locked = true;
      return () => {
        locked = false;
      };
    },
  );
  const post = (path, payload) =>
    app.inject({ method: "POST", url: "/api/v1/" + path, payload });
  try {
    assert.equal((await post("account-logout", {})).statusCode, 400);
    assert.deepEqual(calls, []);
    const first = post("account-logout", { confirm: true }).then((r) => r);
    await readStarted.promise;
    assert(accountBusy());
    assert(locked);
    assert.equal((await post("login", { op: "start" })).statusCode, 409);
    assert.equal(
      (await post("account-logout", { confirm: true })).statusCode,
      409,
    );
    readResult.resolve({ requiresOpenaiAuth: true }); // No explicit account: null.
    const result = await first;
    assert.equal(result.statusCode, 502);
    assert.equal(result.json().issue.code, "auth.logoutUnknown");
    assert.equal(result.json().issue.recovery, "reconcile");
    assert.equal(accountBusy(), false);
    assert.equal(locked, false);
    assert.deepEqual(calls, [
      ["account/logout", undefined],
      ["account/read", { refreshToken: false }],
    ]);
  } finally {
    readResult.resolve({});
    await app.close();
  }
});
