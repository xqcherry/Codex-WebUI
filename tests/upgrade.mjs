// Usage: node tests/upgrade.mjs OLD_DIST NEW_DIST (verified extracts).
// All services are transient and use a private profile; never manage the installed unit.
import { offlineProbe } from "./offline.mjs";
import { execFileSync } from "node:child_process";
import { once } from "node:events";
import { randomUUID } from "node:crypto";
import { mkdtemp, readFile, realpath, rm, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import { join } from "node:path";
import { createServer } from "node:net";
import { setTimeout as wait } from "node:timers/promises";
import assert from "node:assert/strict";
import { codexLauncher } from "../apps/bff/compat.mts";
const cli = await codexLauncher();
assert.equal(
  process.argv.length,
  4,
  "supply the old and new package directories",
);
const [old, next] = await Promise.all(
  process.argv.slice(2).map((v) => realpath(v)),
);
assert.notEqual(old, next);
const root = await mkdtemp(join(homedir(), "webui-upgrade-"));
try {
  const offline = offlineProbe(root, cli);
  offline(`
import sys,time
from native import Path,setup,terminal,wait_tui,server,history,check
root=Path(sys.argv[1])
setup(root)
with terminal(root,'upgrade-retention-marker') as tui:
    wait_tui(tui,'upgrade-retention-marker')
    time.sleep(1)
with server(root) as s:
    thread, = s.listing()
    tid=thread['id']
    check(history(s,tid)==['upgrade-retention-marker'],'pre-upgrade native history')
    (root/'thread-id').write_text(tid)
`);
  const threadId = await readFile(join(root, "thread-id"), "utf8");
  const project = join(root, "project");
  const home = join(root, "A", ".codex");
  let registered = false;
  const prefs = join(home, "webui/preferences.json");
  const socket = createServer().listen(0, "127.0.0.1");
  await once(socket, "listening");
  const PORT = String(socket.address().port);
  socket.close();
  await once(socket, "close");
  const env = {
    HOME: join(root, "A"),
    CODEX_HOME: home,
    CODEX_BIN: cli,
    PATH: process.env.PATH,
    LANG: "C.UTF-8",
    PORT,
  };
  const origin = "http://127.0.0.1:" + PORT;
  async function run(cwd, verify) {
    const node = (...args) =>
      execFileSync(process.execPath, args, { cwd, env, encoding: "utf8" });
    const version = JSON.parse(
      await readFile(join(cwd, "package.json")),
    ).version;
    const unit = "webui-upgrade-" + randomUUID() + ".service";
    const config = node("deploy/service.mjs", "print");
    for (const value of [cwd, home, cli, "PORT=" + PORT])
      assert(config.includes(value));
    execFileSync("systemd-run", [
      "--user",
      "--quiet",
      "--collect",
      "--unit=" + unit,
      "--working-directory=" + cwd,
      "-p",
      "UMask=0077",
      "/usr/bin/env",
      "-i",
      ...Object.entries(env).map(([k, v]) => k + "=" + v),
      process.execPath,
      "apps/bff/main.mts",
    ]);
    try {
      let ready = false;
      for (let i = 0; i < 120; i++) {
        try {
          const response = await fetch(origin, {
            signal: AbortSignal.timeout(1000),
          });
          await response.text();
          if (response.ok) {
            ready = true;
            break;
          }
        } catch {}
        await wait(150);
      }
      assert(ready, "service failed to listen");
      const [url, pair] = node("apps/bff/open.mts").trim().split("\n");
      assert.equal(url, origin);
      const headers = {
        origin,
        "content-type": "application/json",
        "x-webui": "1",
        "sec-fetch-site": "same-origin",
      };
      const post = (path, body = {}) =>
        fetch(origin + "/api/v1/" + path, {
          method: "POST",
          headers,
          body: JSON.stringify(body),
          signal: AbortSignal.timeout(5000),
        });
      const session = await post("session", { code: pair.split("：")[1] });
      assert.equal(session.status, 200);
      headers.cookie = session.headers.get("set-cookie").split(";")[0];
      headers["x-page"] = (await session.json()).page;
      assert.equal((await (await post("status")).json()).online, true);
      const history = await post("history", { threadId });
      assert.equal(history.status, 200);
      const page = await history.json();
      assert.equal(page.thread.id, threadId);
      assert.deepEqual(
        page.turns
          .flatMap((t) => t.items)
          .filter((x) => x.type === "userMessage")
          .flatMap((x) => x.content.map((c) => c.text)),
        ["upgrade-retention-marker"],
      );
      if (!registered) {
        const { key } = await (await post("resolve", { cwd: project })).json();
        assert.equal(
          (await post("project", { op: "add", cwd: project, key })).status,
          200,
        );
        assert.equal(
          (await post("project", { op: "pin", cwd: project })).status,
          200,
        );
        registered = true;
      }
      const [entry] = await (await post("projects")).json();
      assert.equal(entry.cwd, project);
      assert(entry.pinned && entry.available);
      await verify(post);
      await post("logout");
      assert.equal((await post("status")).status, 401);
      console.log(
        cwd === old ? "original" : "candidate",
        version,
        "native thread, pinned project, preferences, logout OK",
      );
    } finally {
      execFileSync("systemctl", ["--user", "stop", unit]);
    }
  }
  await run(old, async (post) =>
    assert.equal(
      (await (await post("preferences", { theme: "dark" })).json()).theme,
      "dark",
    ),
  );
  const before = await readFile(prefs);
  await run(next, async (post) => {
    assert.equal((await (await post("preferences")).json()).theme, "dark");
    assert.equal(
      (await (await post("preferences", { left: 302 })).json()).left,
      302,
    );
  });
  assert.deepEqual(await readFile(prefs + ".bak"), before);
  const upgraded = await readFile(prefs);
  await run(old, async (post) => {
    const p = await (await post("preferences")).json();
    assert.equal(p.left, 302);
    assert.equal(p.theme, "dark");
  });
  assert.deepEqual(await readFile(prefs), upgraded);
  for (const text of ['{"version":999,"value":{}}', '{"broken":']) {
    await writeFile(prefs, text);
    await run(next, async (post) => {
      assert.equal((await (await post("preferences")).json()).locked, true);
      assert.equal((await post("preferences", { theme: "light" })).status, 409);
    });
    assert.equal(await readFile(prefs, "utf8"), text);
  }
  console.log(
    "upgrade and old-version reread; backup, unknown and malformed files preserved",
  );
} finally {
  await rm(root, { recursive: true, force: true });
}
