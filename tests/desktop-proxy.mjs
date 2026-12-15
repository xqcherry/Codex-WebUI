import assert from "node:assert/strict";
import test from "node:test";
import { nativeEnvironment } from "../apps/bff/desktop-proxy.mts";

const manual = {
  "/mode": "'manual'",
  "/use-same-proxy": "true",
  "/ignore-hosts": "['*.local', '10.0.0.0/8']",
  ".http/use-authentication": "false",
  ".http/host": "'127.0.0.1'",
  ".http/port": "7892",
};
const read =
  (overrides = {}) =>
  async (schema, key) => {
    const value = { ...manual, ...overrides }[schema + "/" + key];
    assert.notEqual(value, undefined);
    return value;
  };

test("desktop manual proxy reaches both transports without proxying loopback", async () => {
  const env = { CODEX_HOME: "/fixture" };
  assert.deepEqual(await nativeEnvironment(env, read()), {
    ...env,
    HTTP_PROXY: "http://127.0.0.1:7892",
    HTTPS_PROXY: "http://127.0.0.1:7892",
    NO_PROXY: "localhost,127.0.0.1,::1,.local,10.0.0.0/8",
    no_proxy: "localhost,127.0.0.1,::1,.local,10.0.0.0/8",
  });
  assert.deepEqual(Object.keys(env), ["CODEX_HOME"]);
});

test("explicit proxy takes precedence; separate HTTPS and bypass settings work", async () => {
  const explicit = { https_proxy: "http://explicit.test:8080" };
  assert.equal(
    await nativeEnvironment(explicit, () => assert.fail()),
    explicit,
  );
  const split = await nativeEnvironment(
    { no_proxy: "internal.test" },
    read({
      "/use-same-proxy": "false",
      ".https/host": "'::1'",
      ".https/port": "9000",
    }),
  );
  assert.equal(split.HTTPS_PROXY, "http://[::1]:9000");
  assert.equal(split.NO_PROXY, "localhost,127.0.0.1,::1,internal.test");
});

test("automatic, protected, invalid or unavailable desktop settings are ignored", async () => {
  const original = {};
  for (const get of [
    read({ "/mode": "'auto'" }),
    read({ ".http/use-authentication": "true" }),
    read({ ".http/port": "65536" }),
    async () => {
      throw Error("not installed");
    },
  ])
    assert.equal(await nativeEnvironment(original, get), original);
});
