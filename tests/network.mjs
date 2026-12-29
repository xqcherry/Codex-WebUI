import assert from "node:assert/strict";
import test from "node:test";
import {
  mkdtemp,
  mkdir,
  readFile,
  rm,
  stat,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { randomUUID } from "node:crypto";
import { networkIssue, publicTurnError } from "../apps/bff/network-error.mts";
import { proxyEnvironment } from "../apps/bff/desktop-proxy.mts";

test("only explicit proxy evidence gets a proxy diagnosis; errors never expose raw text", () => {
  const failure = (message, codexErrorInfo) => ({
    message: message + " PRIVATE_SECRET",
    codexErrorInfo,
  });
  const cases = [
    [
      failure("request failed", {
        httpConnectionFailed: { httpStatusCode: 407 },
      }),
      "proxy.auth",
    ],
    [failure("proxy connect error: Connection refused"), "proxy.refused"],
    [failure("failed to connect to the proxy"), "proxy.failed"],
    [failure("request timed out"), "provider.timeout"],
    [failure("Connection refused"), "provider.disconnected"],
    [
      failure("stream disconnected", {
        responseStreamDisconnected: { httpStatusCode: null },
      }),
      "provider.disconnected",
    ],
    [
      failure("unexpected upstream HTTP 503", {
        httpConnectionFailed: { httpStatusCode: 503 },
      }),
      "provider.overloaded",
    ],
    [failure("unexpected response"), "turn.failed"],
  ];
  for (const [input, code] of cases) {
    const result = publicTurnError(input);
    assert.equal(result.code, code);
    assert.equal(result.proxy, code.startsWith("proxy."));
    assert(!JSON.stringify(result).includes("PRIVATE_SECRET"));
  }
  assert.equal(
    networkIssue({ message: "模型回答说到代理，但没有代理错误" }),
    undefined,
  );
});

test("manual mode replaces case-insensitive overrides and retains loopback bypass", async () => {
  const vars = {
    https_proxy: "http://legacy:80",
    ALL_PROXY: "old",
    no_proxy: "local.test",
    CODEX_HOME: "/fixture",
  };
  const manual = await proxyEnvironment(vars, {
    mode: "manual",
    address: "http://127.0.0.1:7892",
  });
  assert.equal(manual.source, "manual");
  assert.deepEqual(manual.env, {
    CODEX_HOME: "/fixture",
    HTTP_PROXY: "http://127.0.0.1:7892",
    HTTPS_PROXY: "http://127.0.0.1:7892",
    NO_PROXY: "localhost,127.0.0.1,::1,local.test",
    no_proxy: "localhost,127.0.0.1,::1,local.test",
  });
  assert.deepEqual(await proxyEnvironment(vars, { mode: "auto" }), {
    env: {
      ...vars,
      NO_PROXY: manual.env.NO_PROXY,
      no_proxy: manual.env.no_proxy,
    },
    source: "environment",
  });
});

test("proxy settings persist privately, apply only when idle, and can be corrected offline", async (t) => {
  const root = await mkdtemp(join(tmpdir(), "webui-proxy-config-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  await mkdir(join(root, "home"), { mode: 0o700 });
  process.env.CODEX_HOME = join(root, "home");
  const { networkSettings } = await import("../apps/bff/network.mts");
  const settings = await networkSettings();
  let applied = { mode: "auto" },
    idle = false,
    reloaded = 0,
    online = true,
    threadStatus = "idle";
  const id = randomUUID();
  const cli = {
    state: () => ({
      online,
      generation: 1,
      attempt: online ? 0 : -1,
      proxySource: applied.mode === "auto" ? "none" : "manual",
    }),
    proxyMode: () => applied,
    call: async (method) =>
      method === "thread/loaded/list"
        ? { data: [id], nextCursor: null }
        : { thread: { id, status: { type: threadStatus } } },
    applyProxy: async (config) => {
      applied = config;
      reloaded++;
    },
  };
  const action = (body) => settings.handle(body, cli, () => idle);
  const save = (address) => ({
    op: "save",
    config: { mode: "manual", address },
  });
  for (const invalid of [
    "socks5://localhost:7892",
    "http://u:p@host",
    "https://host/x",
    "http://127.0.0.1:0",
    "http://host:65536",
    "http://host?token=x",
  ])
    await assert.rejects(action(save(invalid)), /HTTP\/HTTPS/);
  const result = await action(save("http://127.0.0.1:7892"));
  assert.equal(result.pending, true);
  assert.equal(reloaded, 0);
  const file = join(root, "home", "webui", "network.json");
  assert.equal((await stat(file)).mode & 0o777, 0o600);
  assert.equal(
    JSON.parse(await readFile(file, "utf8")).value.address,
    "http://127.0.0.1:7892",
  );
  idle = true;
  threadStatus = "active";
  assert.equal((await action({ op: "apply" })).pending, true);
  assert.equal(reloaded, 0);
  threadStatus = "idle";
  assert.equal((await action({ op: "apply" })).pending, false);
  assert.equal(reloaded, 1);
  online = false;
  await action({ op: "save", config: { mode: "auto" } });
  assert.equal(reloaded, 2);
  const offline = await settings.handle(
    save("https://proxy.test"),
    null,
    () => false,
  );
  assert.equal(offline.pending, true);
  assert.match(offline.notice, /重启/);
  await writeFile(file, "invalid");
  const locked = await networkSettings();
  assert.equal(
    (await locked.handle({ op: "read" }, null, () => false)).locked,
    true,
  );
  await assert.rejects(
    locked.handle(save("http://proxy.test"), null, () => false),
  );
  assert.equal(await readFile(file, "utf8"), "invalid");
});
