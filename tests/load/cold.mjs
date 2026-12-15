// Separate process-cold pairing measurements. Never starts the soak runner.
import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import { once } from "node:events";
import { mkdtemp, mkdir, rm, writeFile } from "node:fs/promises";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { createInterface } from "node:readline";
import { chromium } from "playwright";

const cwd = resolve(process.env.TEST_APP_ROOT || ".");
const browser = await chromium.launch({ executablePath: process.env.CHROMIUM });
const results = [];
const errors = [];
async function measure(root) {
  const socket = createServer().listen(0, "127.0.0.1");
  await once(socket, "listening");
  const PORT = String(socket.address().port);
  socket.close();
  await once(socket, "close");
  assert.notEqual(PORT, "43101");
  const env = {
    HOME: root,
    CODEX_HOME: join(root, ".codex"),
    LOAD_ROOT: root,
    CODEX_BIN: resolve("tests/load/cli.mjs"),
    LANG: "C.UTF-8",
    PATH: process.env.PATH,
    PORT,
  };
  const sessions = join(env.CODEX_HOME, "sessions");
  await mkdir(sessions, { recursive: true, mode: 0o700 });
  await mkdir(join(root, "project"));
  for (let i = 0; i < 1000; i++)
    await writeFile(
      join(
        sessions,
        "load-00000000-0000-4000-8000-" +
          String(i).padStart(12, "0") +
          ".jsonl",
      ),
      "",
    );
  const context = await browser.newContext();
  const start = performance.now();
  const child = spawn(process.execPath, ["apps/bff/main.mts"], {
    env,
    cwd,
    stdio: ["ignore", "pipe", "inherit"],
  });
  const exit = once(child, "exit");
  try {
    const [line] = await once(
      createInterface({ input: child.stdout }),
      "line",
      { signal: AbortSignal.timeout(25000) },
    );
    const startupMs = Math.round(performance.now() - start);
    const url = "http://127.0.0.1:" + PORT;
    assert(line.startsWith(url + " "));
    const [origin, code] = execFileSync(
      process.execPath,
      ["apps/bff/open.mts"],
      { env, cwd, encoding: "utf8", timeout: 8000 },
    )
      .trim()
      .split("\n");
    assert.equal(origin, url);
    const page = await context.newPage();
    page.on("pageerror", (e) => errors.push(e.message));
    page.setDefaultTimeout(10000);
    const navigation = performance.now();
    await page.goto(origin);
    await page.locator("form input").waitFor();
    const loginMs = Math.round(performance.now() - navigation);
    await page.locator("form input").fill(code.split("：")[1]);
    const paired = performance.now();
    await page.locator("form button").click();
    await page.locator(".folder button[aria-expanded=false]").first().click();
    await page
      .locator("nav .thread")
      .first()
      .filter({ hasText: "样本 0" })
      .waitFor();
    await page.evaluate(
      () =>
        new Promise((r) =>
          requestAnimationFrame(() => requestAnimationFrame(() => r(true))),
        ),
    );
    const visibleMs = Math.round(performance.now() - paired);
    assert.equal(await page.getByRole("alert").count(), 0);
    assert.deepEqual(errors, []);
    return { startupMs, loginMs, visibleMs };
  } finally {
    await context.close();
    child.kill("SIGTERM");
    assert.equal((await exit)[0], 0);
  }
}
try {
  for (let i = 0; i < 30; i++) {
    const root = await mkdtemp(join(tmpdir(), "webui-cold-"));
    try {
      const sample = await measure(root);
      results.push(sample);
      console.log(JSON.stringify({ round: i + 1, ...sample }));
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  }
  const p95 = (key) =>
    results.map((r) => r[key]).sort((a, b) => a - b)[
      Math.ceil(results.length * 0.95) - 1
    ];
  console.log(
    JSON.stringify({
      rounds: results.length,
      startupP95: p95("startupMs"),
      loginP95: p95("loginMs"),
      pairedToVisibleP95: p95("visibleMs"),
    }),
  );
  assert.equal(results.length, 30);
  assert(p95("visibleMs") <= 5000);
} finally {
  await browser.close();
}
