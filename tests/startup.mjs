// Run against the built tree or a verified release using TEST_APP_ROOT.
// The installed CLI supplies a real stable schema. Faults are local fixtures only.
import { chineseUI } from "./chinese-ui.mjs";
import assert from "node:assert/strict";
import { execFileSync, spawn, spawnSync } from "node:child_process";
import { once } from "node:events";
import {
  mkdir,
  mkdtemp,
  readFile,
  realpath,
  rm,
  symlink,
  writeFile,
} from "node:fs/promises";
import { createServer } from "node:net";
import { homedir } from "node:os";
import { join, resolve } from "node:path";
import { createInterface } from "node:readline";
import { chromium } from "playwright";
import { codexLauncher } from "../apps/bff/compat.mts";

const cli = await codexLauncher();
const cwd = resolve(process.env.TEST_APP_ROOT || ".");
const root = await mkdtemp(join(homedir(), "webui-startup-"));
let browser;
try {
  const home = join(root, ".codex"),
    bin = join(root, "bin"),
    mock = join(root, "fixture");
  await mkdir(home, { mode: 0o700 });
  await mkdir(bin);
  await symlink(cli, join(bin, "codex"));
  const socket = createServer().listen(0, "127.0.0.1");
  await once(socket, "listening");
  const PORT = String(socket.address().port);
  socket.close();
  await once(socket, "close");
  const base = {
    HOME: root,
    CODEX_HOME: home,
    PORT,
    PATH: bin + ":/usr/bin:/bin",
    LANG: "C.UTF-8",
  };
  const origin = "http://127.0.0.1:" + PORT;
  const app = ["apps/bff/main.mts"];
  const run = (env, ...args) =>
    execFileSync(process.execPath, args, {
      cwd,
      env,
      encoding: "utf8",
      timeout: 10000,
    });
  const fixture = `#!/bin/sh
echo "$1 $2" >> "$HOME/commands"
case "$1 $2" in
 "--version ") echo "codex-cli 7.8.9";;
 "app-server generate-json-schema")
   codex "$@" || exit 1
   if [ "$FAULT" = schema ]; then echo '{"oneOf":[]}' > "$4/ServerRequest.json"; fi;;
 "app-server --stdio")
   read -r init
   echo '{"id":1,"result":{"platformOs":"linux","userAgent":"wrong/7.8.9","codexHome":"wrong"}}'
   cat >/dev/null;;
 *) exit 1;;
esac
`;
  await writeFile(mock, fixture, { mode: 0o700 });
  browser = await chromium.launch({ executablePath: process.env.CHROMIUM });
  async function trial(env, expected) {
    const service = spawn(process.execPath, app, {
      env,
      cwd,
      stdio: ["ignore", "pipe", "pipe"],
    });
    const done = once(service, "exit");
    const lines = createInterface({ input: service.stdout });
    let log = "";
    service.stderr.on("data", (chunk) => (log += chunk));
    try {
      const [line] = await Promise.race([
        once(lines, "line", { signal: AbortSignal.timeout(25000) }),
        done.then(() => {
          throw new Error("test instance exited before listening");
        }),
      ]);
      assert(line.startsWith(origin + " "));
      if (!expected) {
        // A second process with the same home must fail before it starts a CLI.
        const duplicate = spawnSync(process.execPath, app, {
          env: { ...env, CODEX_BIN: mock },
          cwd,
          encoding: "utf8",
          timeout: 8000,
        });
        assert.equal(duplicate.status, 1);
        assert.match(duplicate.stderr, /已有实例/);
        const other = join(root, "other");
        await mkdir(other, { mode: 0o700 });
        const wrong = {
          ...env,
          CODEX_HOME: other,
          CODEX_BIN: join(root, "missing"),
        };
        const occupied = spawnSync(process.execPath, app, {
          env: wrong,
          cwd,
          encoding: "utf8",
          timeout: 8000,
        });
        assert.equal(occupied.status, 1);
        assert.match(occupied.stderr, /EADDRINUSE/);
        const unavailable = spawnSync(process.execPath, ["apps/bff/open.mts"], {
          env: wrong,
          cwd,
          encoding: "utf8",
          timeout: 7000,
        });
        assert.equal(unavailable.status, 1);
        assert.equal(unavailable.stdout, "");
        const unit = run(env, "deploy/service.mjs", "print");
        assert(
          unit.includes('Environment="CODEX_BIN=' + join(bin, "codex") + '"'),
        );
        const pid = Number(
          (
            await readFile(
              "/proc/" + service.pid + "/task/" + service.pid + "/children",
              "utf8",
            )
          ).trim(),
        );
        assert.equal(
          await realpath("/proc/" + pid + "/exe"),
          await realpath(cli),
        );
      }
      const [url, pair] = run(env, "apps/bff/open.mts").trim().split("\n");
      assert.equal(url, origin);
      const code = pair.split("：")[1];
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
      assert.equal((await post("status")).status, 401);
      const session = await post("session", { code });
      assert.equal(session.status, 200);
      headers.cookie = session.headers.get("set-cookie").split(";")[0];
      headers["x-page"] = (await session.json()).page;
      const res = await post("status");
      assert.equal(res.headers.get("cache-control"), "no-store");
      const status = await res.json();
      if (expected) {
        assert.match(status.startupFault, expected);
        assert.match(status.startupIssue.code, /^runtime\./);
        assert.ok(status.startupIssue.diagnosticId);
        for (const path of [
          "action",
          "answer",
          "list",
          "history",
          "files",
          "git",
          "projects",
          "events",
          "models",
          "integrations",
        ])
          assert.equal((await post(path)).status, 404, path);
        const page = await browser.newPage();
        try {
          page.setDefaultTimeout(5000);
          const [, ticket] = run(env, "apps/bff/open.mts").trim().split("\n");
          await chineseUI(page);
          await page.goto(origin);
          await page.getByLabel("访问密钥").fill(ticket.split("：")[1]);
          await page.keyboard.press("Enter");
          await page.getByRole("heading", { name: "本机诊断" }).waitFor();
          assert.match(await page.locator(".diagnosis").innerText(), expected);
          assert.equal(await page.locator("textarea").count(), 0);
        } finally {
          await page.close();
        }
        console.log("diagnostics only:", status.startupFault);
      } else {
        assert.equal(status.online, true);
        assert.match(status.compatibility, /通过/);
        assert.equal(
          "codex-cli " + status.version,
          execFileSync(cli, ["--version"], { env, encoding: "utf8" }).trim(),
        );
        console.log(
          "real PATH launcher, stable systemd entry, active CLI, duplicate and occupied-port rejection OK",
        );
      }
      assert(!log.includes(code));
      assert.equal((await post("logout")).status, 200);
    } finally {
      if (service.exitCode === null && service.signalCode === null)
        service.kill("SIGINT");
      const [rc] = await done;
      assert.equal(rc, 0);
    }
  }
  await trial(base);
  await symlink("/usr/bin/flock", join(root, "flock"));
  await trial({ ...base, PATH: root }, /PATH 中找不到/);
  await trial(
    { ...base, CODEX_BIN: join(root, "missing") },
    /CODEX_BIN 指定的程序不可执行/,
  );
  await trial(
    { ...base, CODEX_BIN: mock, FAULT: "schema" },
    /7\.8\.9.*缺少协议方法.*requestApproval/,
  );
  await trial(
    { ...base, CODEX_BIN: mock, FAULT: "handshake" },
    /7\.8\.9.*握手标识或平台不匹配/,
  );
  assert.deepEqual(
    (await readFile(join(root, "commands"), "utf8"))
      .trim()
      .split("\n")
      .map((s) => s.trim()),
    [
      "--version",
      "app-server generate-json-schema",
      "--version",
      "app-server generate-json-schema",
      "app-server generate-json-schema", // experimental contracts
      "app-server --stdio",
    ],
  );
  console.log(
    "no automatic update; diagnostic UI and business route isolation OK",
  );
} finally {
  await browser?.close();
  await rm(root, { recursive: true, force: true });
}
