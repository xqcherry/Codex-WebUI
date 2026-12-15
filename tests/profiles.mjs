// Two disposable profiles under the current UID, not a cross-UID substitute.
import assert from "node:assert/strict";
import { spawn, execFileSync, spawnSync } from "node:child_process";
import { once } from "node:events";
import { createServer } from "node:net";
import { mkdtemp, chmod, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { resolve, join } from "node:path";
import { createInterface } from "node:readline";

const cwd = resolve(process.env.TEST_APP_ROOT || ".");
const root = await mkdtemp(join(tmpdir(), "webui-profiles-"));
const active = new Set();
async function stop(child) {
  if (active.has(child)) {
    const closed = once(child, "exit");
    child.kill("SIGTERM");
    assert.equal((await closed)[0], 0);
  }
}
async function start(port) {
  if (!port) {
    const sock = createServer().listen(0, "127.0.0.1");
    await once(sock, "listening");
    port = sock.address().port;
    sock.close();
    await once(sock, "close");
  }
  assert.notEqual(port, 43101);
  const home = await mkdtemp(join(root, "user-"));
  // Diagnostic mode exercises pairing and status independently of CLI state.
  const env = {
    CODEX_HOME: home,
    HOME: home,
    PORT: String(port),
    PATH: process.env.PATH,
    CODEX_BIN: join(home, "missing"),
  };
  const args = ["apps/bff/main.mts"];
  await chmod(home, 0o777);
  const rejected = spawnSync(process.execPath, args, {
    cwd,
    env,
    timeout: 5000,
    encoding: "utf8",
  });
  assert.equal(rejected.status, 1);
  assert.match(rejected.stderr, /CODEX_HOME 所有者或权限异常/);
  await chmod(home, 0o700);
  const child = spawn(process.execPath, args, {
    cwd,
    env,
    stdio: ["ignore", "pipe", "ignore"],
  });
  active.add(child);
  child.once("exit", () => active.delete(child));
  const [line] = await once(createInterface({ input: child.stdout }), "line", {
    signal: AbortSignal.timeout(10000),
  });
  const origin = "http://127.0.0.1:" + port;
  assert(line.startsWith(origin + " "));
  const post = (name, body = {}, auth = {}) =>
    fetch(origin + "/api/v1/" + name, {
      method: "POST",
      headers: {
        origin,
        "content-type": "application/json",
        "sec-fetch-site": "same-origin",
        "x-webui": "1",
        ...auth,
      },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(5000),
    });
  const [url, ticket] = execFileSync(process.execPath, ["apps/bff/open.mts"], {
    cwd,
    env,
    encoding: "utf8",
  })
    .trim()
    .split("\n");
  assert.equal(url, origin);
  const session = await post("session", { code: ticket.split("：")[1] });
  assert.equal(session.status, 200);
  const { page, factor } = await session.json();
  const auth = {
    cookie: session.headers.get("set-cookie").split(";")[0],
    "x-page": page,
  };
  assert.equal((await post("status", {}, auth)).status, 200);
  return { child, post, auth, factor, port };
}
async function separate(a, b) {
  assert.equal((await b.post("status", {}, a.auth)).status, 401);
  assert.equal(
    (await b.post("session", { factor: a.factor }, a.auth)).status,
    401,
  );
  assert.equal((await b.post("status", {}, b.auth)).status, 200);
}
try {
  const a = await start(),
    b = await start();
  await separate(a, b);
  await separate(b, a);
  await stop(a.child);
  const c = await start(a.port);
  await separate(a, c);
  await separate(b, c);
  console.log(
    "same UID: parallel profiles, port reuse, stale cookie/page/factor and world-writable home rejection OK",
  );
} finally {
  await Promise.all([...active].map(stop));
  await rm(root, { recursive: true, force: true });
}
