import { chineseUI } from "./chinese-ui.mjs";
import { offlineProbe } from "./offline.mjs";
import { roundtrip } from "./roundtrip.mjs";
// Real Codex, isolated HOME, no credentials. Only the test's own app-server is stopped.
import { chromium } from "playwright";
import { execFileSync, spawn } from "node:child_process";
import { mkdtemp, readFile, realpath, rm } from "node:fs/promises";
import { homedir } from "node:os";
import { join } from "node:path";
import { once } from "node:events";
import { createServer } from "node:net";
import { createInterface } from "node:readline";
import assert from "node:assert/strict";
import { codexLauncher } from "../apps/bff/compat.mts";

const rounds = Number(process.argv[2] ?? 20);
assert(Number.isSafeInteger(rounds) && rounds > 0);
const cli = await codexLauncher();
const root = await mkdtemp(join(homedir(), "webui-recovery-"));
const appRoot = process.env.TEST_APP_ROOT || process.cwd();
const offline = offlineProbe(root, cli);
let server, browser;
try {
  offline(`
import sys,time
from native import Path,setup,terminal,wait_tui,create
root=Path(sys.argv[1])
setup(root)
with terminal(root,'native-recovery-marker') as tui:
    wait_tui(tui,'native-recovery-marker')
    time.sleep(1)
create(root,'m0_other_client','other-client-marker')
`);
  const socket = createServer().listen(0, "127.0.0.1");
  await once(socket, "listening");
  const PORT = String(socket.address().port);
  socket.close();
  await once(socket, "close");
  assert.notEqual(PORT, "43101");
  const env = {
    HOME: join(root, "A"),
    CODEX_HOME: join(root, "A/.codex"),
    CODEX_BIN: cli,
    PATH: process.env.PATH,
    LANG: "C.UTF-8",
    PORT,
  };
  server = spawn(process.execPath, ["apps/bff/main.mts"], {
    env,
    cwd: appRoot,
    stdio: ["ignore", "pipe", "inherit"],
  });
  const output = createInterface({ input: server.stdout });
  const [line] = await once(output, "line", {
    signal: AbortSignal.timeout(25000),
  });
  const origin = "http://127.0.0.1:" + PORT;
  assert(line.startsWith(origin));
  browser = await chromium.launch({ executablePath: process.env.CHROMIUM });
  const pages = [],
    writes = [],
    errors = [];
  for (let i = 0; i < 3; i++) {
    const p = await browser.newPage();
    p.setDefaultTimeout(8000);
    p.on("pageerror", (e) => errors.push(e.message));
    p.on("request", (r) => {
      if (r.url().endsWith("/action")) writes.push(r.method());
    });
    const pair = execFileSync(process.execPath, ["apps/bff/open.mts"], {
      env,
      cwd: appRoot,
      encoding: "utf8",
    });
    assert(pair.startsWith(origin));
    await chineseUI(p);
    await p.goto(origin);
    await p.locator("form input").fill(pair.trim().split("：")[1]);
    await p.locator("form button").click();
    await p.locator(".folder button[aria-expanded=false]").first().click();
    const threads = p.locator("nav .thread");
    await threads.first().waitFor();
    assert.equal(await threads.count(), 1);
    await threads.first().click();
    await p
      .locator(".scroll .user")
      .filter({ hasText: "native-recovery-marker" })
      .waitFor();
    await p.getByLabel("消息", { exact: true }).fill("draft-" + i);
    pages.push(p);
  }
  console.log("TUI history visible in 3 pages; foreign client excluded");
  const samples = [];
  for (let n = 0; n < rounds; n++) {
    const parent = server.pid;
    const children = await readFile(
      "/proc/" + parent + "/task/" + parent + "/children",
      "utf8",
    );
    assert.match(children.trim(), /^\d+$/);
    const pid = Number(children.trim());
    assert.equal(await realpath("/proc/" + pid + "/exe"), await realpath(cli));
    const args = (await readFile("/proc/" + pid + "/cmdline", "utf8")).split(
      "\0",
    );
    assert.deepEqual(args.slice(1), ["app-server", "--stdio", ""]);
    assert.equal(server.exitCode, null);
    const start = Date.now();
    process.kill(pid, "SIGTERM");
    await Promise.all(
      pages.map(async (p, i) => {
        await p.getByText("正在重连 · 暂停发送", { exact: true }).waitFor();
        const [response] = await Promise.all([
          p.waitForResponse((r) => r.url().endsWith("/history") && r.ok()),
          p.getByText("Local", { exact: true }).waitFor(),
        ]);
        assert.match(await response.text(), /native-recovery-marker/);
        assert.equal(await p.locator("nav .thread").count(), 1);
        assert.equal(
          await p.getByLabel("消息", { exact: true }).inputValue(),
          "draft-" + i,
        );
        assert.equal(
          await p
            .locator(".scroll .user")
            .filter({ hasText: "native-recovery-marker" })
            .count(),
          1,
        );
      }),
    );
    samples.push(Date.now() - start);
  }
  assert.deepEqual(writes, []);
  assert.deepEqual(errors, []);
  const p95 = samples.sort((a, b) => a - b)[Math.ceil(rounds * 0.95) - 1];
  console.log({ rounds, p95, max: samples.at(-1), writes: writes.length });
  assert(p95 <= 5000);
  const first = pages[0];
  const send = first.getByTitle("发送", { exact: true });
  assert(await send.isDisabled());
  await first.locator("footer button").filter({ hasText: "确认项目" }).click();
  await first.getByText("选择此文件夹", { exact: true }).click();
  await first.getByText("确认并添加", { exact: true }).click();
  await first.locator(".projectForm").waitFor({ state: "hidden" });
  const input = first.getByLabel("消息", { exact: true });
  await input.fill("web-recovery-marker");
  assert.equal(await input.inputValue(), "web-recovery-marker");
  const [sent] = await Promise.all([
    first.waitForResponse((r) => r.url().endsWith("/action")),
    send.click(),
  ]);
  assert.equal(sent.request().postDataJSON().text, "web-recovery-marker");
  const receipt = await sent.json();
  assert.equal(sent.status(), 200, JSON.stringify(receipt));
  assert(!receipt.failure, receipt.failure);
  assert(receipt.threadId);
  const stop = first.getByTitle("停止", { exact: true });
  await stop.waitFor();
  await Promise.all(
    pages.map(async (p) => {
      const messages = p.locator(".scroll .user");
      await messages.filter({ hasText: "web-recovery-marker" }).waitFor();
      assert.deepEqual(await messages.allTextContents(), [
        "native-recovery-marker",
        "web-recovery-marker",
      ]);
    }),
  );
  assert.deepEqual(writes, ["POST"]);
  const [interrupted] = await Promise.all([
    first.waitForResponse((r) => r.url().endsWith("/action")),
    stop.click(),
  ]);
  assert.equal(interrupted.status(), 200);
  await stop.waitFor({ state: "hidden" });
  await Promise.all(
    pages.map((p) =>
      p
        .locator(".scroll .user")
        .filter({ hasText: "web-recovery-marker" })
        .waitFor(),
    ),
  );
  assert.deepEqual(writes, ["POST", "POST"]);
  await roundtrip(first, offline);
  assert.deepEqual(errors, []);
  await browser.close();
  browser = undefined;
  const stopped = once(server, "exit");
  server.kill("SIGINT");
  await stopped;
  offline(
    `
import sys
from native import Path,server,history,terminal,wait_tui,check
root,tid=Path(sys.argv[1]),sys.argv[2]
with server(root) as s:
    check(history(s,tid)==['native-recovery-marker','web-recovery-marker'],'both user inputs persisted once in order')
with terminal(root,'resume',tid) as tui:
    wait_tui(tui,'web-recovery-marker')
    print('OK TUI resumed the Web continuation after BFF shutdown')
`,
    receipt.threadId,
  );
} finally {
  await browser?.close();
  if (server && server.exitCode === null && server.signalCode === null) {
    const done = once(server, "exit");
    server.kill("SIGTERM");
    await done;
  }
  await rm(root, { recursive: true, force: true });
}
