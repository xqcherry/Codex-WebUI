import { offlineProbe } from "./offline.mjs";
// Exercise the packaged launcher and service files without addressing the user's manager.
import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import { once } from "node:events";
import {
  mkdtemp,
  mkdir,
  writeFile,
  readFile,
  stat,
  rm,
} from "node:fs/promises";
import { createServer } from "node:net";
import { homedir } from "node:os";
import { join, resolve } from "node:path";
import { createInterface } from "node:readline";
import { codexLauncher } from "../apps/bff/compat.mts";

const cwd = resolve(process.env.TEST_APP_ROOT || ".");
const cli = await codexLauncher();
const root = await mkdtemp(join(homedir(), "webui-install-"));
let server;
try {
  const offline = offlineProbe(root, cli);
  offline(`
import sys,time
from native import Path,setup,terminal,wait_tui,server,history,check
root=Path(sys.argv[1])
setup(root)
with terminal(root,'install-retention-marker') as tui:
    wait_tui(tui,'install-retention-marker')
    time.sleep(1)
with server(root) as s:
    thread, = s.listing()
    tid=thread['id']
    check(history(s,tid)==['install-retention-marker'],'pre-install native history')
    (root/'thread-id').write_text(tid)
with terminal(root,'resume',tid) as tui:
    wait_tui(tui,'install-retention-marker')
    check(tui.isalive(),'pre-install TUI resume')
`);
  const user = join(root, "A");
  const home = join(user, ".codex");
  const socket = createServer().listen(0, "127.0.0.1");
  await once(socket, "listening");
  const PORT = String(socket.address().port);
  socket.close();
  await once(socket, "close");
  assert.notEqual(PORT, "43101");
  const env = {
    HOME: user,
    CODEX_HOME: home,
    PORT,
    CODEX_BIN: cli,
    LANG: "C.UTF-8",
    PATH: process.env.PATH,
  };
  const bin = join(root, "bin");
  await mkdir(bin);
  await writeFile(
    join(bin, "systemctl"),
    '#!/bin/sh\necho "$*" >> "$HOME/commands"\n',
    { mode: 0o700 },
  );
  const service = (op) =>
    execFileSync(process.execPath, ["deploy/service.mjs", op], {
      cwd,
      env: { ...env, PATH: bin },
      encoding: "utf8",
    });
  const unit = join(user, ".config/systemd/user/codex-webui.service");
  service("install");
  assert.equal((await stat(unit)).mode & 0o777, 0o600);
  assert.equal(await readFile(unit, "utf8"), service("print"));
  // Parse only the temporary unit, with no connection to the user's bus.
  execFileSync("systemd-analyze", ["--user", "verify", "--man=no", unit], {
    env: { ...env, XDG_RUNTIME_DIR: root },
    timeout: 10000,
  });
  console.log("generated unit passed offline systemd verification");
  await writeFile(join(home, "marker"), "preserve");
  server = spawn(process.execPath, ["apps/bff/main.mts"], {
    cwd,
    env,
    stdio: ["ignore", "pipe", "inherit"],
  });
  const lines = createInterface({ input: server.stdout });
  const [line] = await once(lines, "line", {
    signal: AbortSignal.timeout(25000),
  });
  assert(line.startsWith("http://127.0.0.1:" + PORT + " "));
  for (const TEST_BROWSER of ["chromium", "firefox"]) {
    execFileSync(process.execPath, [resolve("tests/browser.mjs")], {
      cwd,
      env: {
        ...env,
        PLAYWRIGHT_BROWSERS_PATH:
          process.env.PLAYWRIGHT_BROWSERS_PATH ||
          join(homedir(), ".cache/ms-playwright"),
        TEST_BROWSER,
        EXPECTED_THREAD: "install-retention-marker",
        CHROMIUM: process.env.CHROMIUM,
      },
      stdio: "inherit",
      timeout: 90000,
    });
  }
  const closed = once(server, "exit");
  server.kill("SIGTERM");
  assert.equal((await closed)[0], 0);
  service("uninstall");
  await assert.rejects(stat(unit), { code: "ENOENT" });
  assert.equal(await readFile(join(home, "marker"), "utf8"), "preserve");
  assert.equal(
    await readFile(join(user, "commands"), "utf8"),
    "--user daemon-reload\n--user stop codex-webui.service\n--user disable codex-webui.service\n--user daemon-reload\n",
  );
  offline(`
import sys
from native import Path,terminal,wait_tui,server,history,check
root=Path(sys.argv[1])
tid=(root/'thread-id').read_text()
with server(root) as s:
    thread, = s.listing()
    check(thread['id']==tid and history(s,tid)==['install-retention-marker'],'post-uninstall original ID and user message')
with terminal(root,'resume',tid) as tui:
    wait_tui(tui,'install-retention-marker')
    check(tui.isalive(),'post-uninstall TUI resume')
`);
  console.log(
    "private HOME install/uninstall (mock manager), real isolated service and dual-browser login OK",
  );
} finally {
  if (server && server.exitCode === null && !server.signalCode) {
    const closed = once(server, "exit");
    server.kill("SIGTERM");
    await closed;
  }
  await rm(root, { recursive: true, force: true });
}
