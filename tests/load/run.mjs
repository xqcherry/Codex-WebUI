import { chineseUI } from "../chinese-ui.mjs";
import { execFileSync, fork } from "node:child_process";
import { once } from "node:events";
import { mkdtemp, mkdir, stat, writeFile, rm } from "node:fs/promises";
import { resolve, join } from "node:path";
import { tmpdir } from "node:os";
import { createServer } from "node:net";
import { setTimeout as wait } from "node:timers/promises";
import { chromium } from "playwright";
import assert from "node:assert/strict";
const soakSeconds = 7200;
const seconds = Number(process.argv[2] ?? 30);
const soak = seconds >= soakSeconds;
assert(Number.isSafeInteger(seconds) && seconds >= 15);
const root = await mkdtemp(join(tmpdir(), "webui-load-"));
const cwd = join(root, "project"),
  home = join(root, ".codex");
const env = {
  HOME: root,
  PATH: process.env.PATH,
  LANG: "C.UTF-8",
  LOAD_ROOT: root,
  TEST_APP_ROOT: resolve(process.env.TEST_APP_ROOT || "."),
  CODEX_HOME: home,
  CODEX_BIN: resolve("tests/load/cli.mjs"),
};
const port = createServer();
port.listen(0, "127.0.0.1");
await once(port, "listening");
env.PORT = String(port.address().port);
port.close();
await once(port, "close");
for (const path of [cwd, home, join(home, "sessions"), join(home, "webui")])
  await mkdir(path, { mode: 0o700 });
const sidebar = process.env.LOAD_SIDEBAR === "1";
const projectCount = Number(process.env.LOAD_PROJECTS ?? (sidebar ? 120 : 1));
assert(
  Number.isInteger(projectCount) && projectCount >= 1 && projectCount <= 5000,
);
const projects = [];
for (let i = 0; i < projectCount; i++) {
  const path = i ? join(root, "workspace-" + i) : cwd;
  if (i) await mkdir(path);
  const { dev, ino } = await stat(path);
  projects.push({ cwd: path, pinned: false, dev, ino });
}
await writeFile(
  join(home, "webui/projects.json"),
  JSON.stringify({ version: 1, value: projects }),
  { mode: 0o600 },
);
for (let i = 0; i < 1000; i++)
  await writeFile(
    join(
      home,
      "sessions",
      "load-00000000-0000-4000-8000-" + String(i).padStart(12, "0") + ".jsonl",
    ),
    "",
  );
if (sidebar) {
  const threadIds = Array.from({ length: 200 }, (_, i) =>
    "00000000-0000-4000-8000-" + String(i + 800).padStart(12, "0"));
  await writeFile(join(home, "webui/thread-pins.json"),
    JSON.stringify({ version: 1, value: {threadIds} }), { mode: 0o600 });
}
const start = Date.now();
const child = fork("tests/load/server.mjs", [], {
  env,
  execArgv: ["--expose-gc"],
});
const samples = [],
  errors = [],
  list = [],
  history = [];
const p95 = (a) => a.sort((x, y) => x - y)[Math.ceil(a.length * 0.95) - 1];
let browser;
const pages = [];
try {
  const [ready] = await once(child, "message", {
    signal: AbortSignal.timeout(30000),
  });
  assert.equal(ready, "ready");
  const startup = Date.now() - start;
  browser = await chromium.launch({ executablePath: process.env.CHROMIUM });
  const context = await browser.newContext();
  async function open(client = context) {
    const page = await client.newPage();
    page.setDefaultTimeout(10000);
    page.on("pageerror", (e) => errors.push(e.message));
    const [origin, line] = execFileSync(
      process.execPath,
      ["apps/bff/open.mts"],
      { env, cwd: env.TEST_APP_ROOT, encoding: "utf8" },
    )
      .trim()
      .split("\n");
    assert.equal(origin, "http://127.0.0.1:" + env.PORT);
    await chineseUI(page);
    await page.goto(origin);
    await page.locator("form input").fill(line.split("：")[1]);
    const at = Date.now();
    await page.locator("form button").click();
    await page.locator(".folder button[aria-expanded=false]").first().click();
    await page.locator("nav .thread").first().waitFor();
    const coldMs = Date.now() - at;
    assert.ok(coldMs < 5000);
    console.log("paired to visible list ms", coldMs);
    return page;
  }
  if (sidebar) {
    const { checkSidebar } = await import("./sidebar.mjs");
    await checkSidebar(await open(), await open(await browser.newContext()));
    assert.deepEqual(errors, []);
  } else await benchmark(open, context, startup);
} finally {
  await browser?.close();
  if (child.exitCode === null && child.signalCode === null) {
    const done = once(child, "exit");
    if (child.connected) child.disconnect();
    child.kill("SIGTERM");
    const timer = setTimeout(() => child.kill("SIGKILL"), 35000);
    await done;
    clearTimeout(timer);
  }
  await rm(root, { recursive: true, force: true });
}

async function benchmark(open, context, startup) {
  const page = await open();
  pages.push(page);
  if (projectCount > 50) {
    const folders = page.locator("nav .folder");
    const filter = page.getByLabel("筛选项目路径");
    await filter.waitFor();
    assert.equal(await folders.count(), 50);
    await page.getByTitle("下一页项目").click();
    await folders.first().filter({ hasText: "workspace-50" }).waitFor();
    const last = "workspace-" + (projectCount - 1);
    await filter.fill(last);
    await folders.filter({ hasText: last }).waitFor();
    assert.equal(await folders.count(), 1);
    await filter.fill("no-matching-project");
    await page.getByText("没有匹配的项目").waitFor();
    await filter.clear();
    await page.locator("nav .thread").first().waitFor();
  }
  const paint = () =>
    page.evaluate(
      () =>
        new Promise((r) =>
          requestAnimationFrame(() => requestAnimationFrame(() => r(true))),
        ),
    );
  for (let i = 0; i < 30; i++) {
    const begin = Date.now();
    const response = page.waitForResponse((r) => r.url().endsWith("/list"));
    await page.evaluate(() => window.dispatchEvent(new Event("focus")));
    assert.equal((await response).status(), 200);
    await paint();
    list.push(Date.now() - begin);
    const at = Date.now();
    await page
      .locator("nav .thread")
      .nth(i % 2)
      .click();
    await page
      .getByText("样本 " + (i % 2) + " / 消息 9999", { exact: true })
      .waitFor();
    await paint();
    history.push(Date.now() - at);
  }
  console.log(
    JSON.stringify({
      startup,
      listP95: p95(list),
      historyP95: p95(history),
      samples: 30,
    }),
  );
  assert(p95(list) <= 1000 && p95(history) <= 1000);
  // Measure from DOM event dispatch through the next paint, not Playwright
  // locator polling or response time. Wait for revalidation between samples.
  const input = [],
    panel = [],
    cached = [],
    network = [];
  await page.evaluate(() => {
    window.measure = (el, event, valid) =>
      new Promise((resolve, reject) => {
        el.addEventListener(
          event,
          () => {
            const start = performance.now();
            requestAnimationFrame(() =>
              requestAnimationFrame(() => {
                if (!valid())
                  return reject(Error("expected state missing after paint"));
                resolve(performance.now() - start);
              }),
            );
          },
          { capture: true, once: true },
        );
      });
  });
  for (let i = 0; i < 30; i++) {
    const editor = page.locator("textarea").first();
    await editor.evaluate((el) => {
      const old = el.value;
      window.timing = window.measure(el, "input", () => el.value !== old);
    });
    await editor.press("x");
    input.push(await page.evaluate(() => window.timing));
    await editor.fill("");
    panel.push(
      await page.getByTitle("变更", { exact: true }).evaluate((el) => {
        const before = el.getAttribute("aria-expanded");
        const timing = window.measure(
          el,
          "click",
          () => el.getAttribute("aria-expanded") !== before,
        );
        el.click();
        return timing;
      }),
    );
    const index = i % 2;
    const response = page.waitForResponse(
      (r) =>
        r.url().endsWith("/history") &&
        JSON.parse(r.request().postData()).threadId.endsWith(String(index)),
    );
    cached.push(
      await page
        .locator("nav .thread")
        .nth(index)
        .evaluate((el, index) => {
          const timing = window.measure(el, "click", () =>
            document
              .querySelector(".scroll")
              .textContent.includes("样本 " + index + " / 消息 9999"),
          );
          el.click();
          return timing;
        }, index),
    );
    const reply = await response;
    assert.equal(reply.status(), 200);
    await reply.finished();
    const timings = reply.request().timing();
    network.push(timings.responseEnd - timings.requestStart);
    await page
      .getByText("正在核对最近的对话…", { exact: true })
      .waitFor({ state: "hidden" });
  }
  console.log(
    JSON.stringify({
      inputP95: p95(input),
      panelP95: p95(panel),
      cachedP95: p95(cached),
      historyRequestP95: p95(network),
    }),
  );
  assert(p95(input) <= 50 && p95(panel) <= 100 && p95(cached) <= 150);
  pages.push(await open(), await open());
  for (const [i, p] of pages.entries()) {
    await p.locator("nav .thread").nth(i).click();
    await p.getByText("样本 " + i + " / 消息 9999", { exact: true }).waitFor();
    await p.locator("textarea").fill("test");
    const send = p.getByTitle("发送", { exact: true });
    assert(
      await send.isEnabled(),
      "Send disabled: " + (await send.getAttribute("aria-description")),
    );
    const [reply] = await Promise.all([
      p.waitForResponse(
        (r) =>
          r.url().endsWith("/api/v1/action") && r.request().method() === "POST",
      ),
      send.click(),
    ]);
    if (!reply.ok())
      throw Error("Turn request failed: " + (await reply.text()));
    await p.getByTitle("停止", { exact: true }).waitFor();
  }
  for (const [i, p] of pages.entries()) {
    await p
      .locator(".scroll article p")
      .filter({ hasText: "S" + i + ":" })
      .first()
      .waitFor();
    // Inspect each tab independently, including background tabs. Each fixed-size
    // cycle replaces the message; within the cycle every delta must occur once.
    await p.evaluate((index) => {
      window.streamFault = false;
      window.lastTick = 0;
      function validate() {
        const rows = document.querySelectorAll(".scroll article p");
        if (rows.length > 1) window.streamFault = true;
        const text = rows[0]?.textContent.trim();
        if (!text) return;
        const words = text.split(/\s+/);
        let previous = 0;
        for (let j = 0; j < words.length; j += 2) {
          const [name, seq] = words[j].split(":");
          const n = Number(seq);
          if (
            name !== "S" + index ||
            !/^\d{13}$/.test(words[j + 1]) ||
            !Number.isInteger(n) ||
            (previous ? n !== previous + 1 : n % 30 !== 1)
          )
            window.streamFault = true;
          previous = n;
        }
        if (previous < window.lastTick) window.streamFault = true;
        window.lastTick = previous;
      }
      validate();
      new MutationObserver(validate).observe(
        document.querySelector(".scroll"),
        { childList: true, subtree: true, characterData: true },
      );
    }, i);
  }
  const sessions = await Promise.all(
    pages.map((p) => context.newCDPSession(p)),
  );
  await page.bringToFront();
  await page.evaluate(() => {
    window.latency = [];
    let last;
    new MutationObserver(() => {
      const value = document
        .querySelector(".scroll article p")
        ?.textContent.trim()
        .split(" ")
        .at(-1);
      if (
        !value ||
        last === value ||
        !/^\d{13}$/.test(value) ||
        document.hidden
      )
        return;
      last = value;
      requestAnimationFrame(() =>
        requestAnimationFrame(() =>
          window.latency.push(Date.now() - Number(value)),
        ),
      );
    }).observe(document.querySelector(".scroll"), {
      childList: true,
      subtree: true,
      characterData: true,
    });
  });
  // Let all three tabs render two full synthetic message cycles before the
  // steady-state baseline. Warm-up time is not part of the measured interval.
  if (soak) {
    console.log("warm-up: 30s; measured run: " + seconds + "s");
    await wait(30000);
    await page.evaluate(() => {
      window.latency = [];
    });
  }
  // Keep one tab reading an older row while all three streams continue.
  const reader = pages[1];
  await reader.bringToFront();
  await reader.locator(".scroll").evaluate((el) => (el.scrollTop = 2400));
  await reader.locator(".latest").waitFor();
  await reader.waitForTimeout(400);
  const anchor = () =>
    reader.locator(".scroll").evaluate((el) => {
      const top = el.getBoundingClientRect().top;
      const row = Array.from(el.querySelectorAll("[data-row]")).find(
        (r) => r.getBoundingClientRect().bottom > top,
      );
      return row
        ? {
            key: row.dataset.row,
            offset: row.getBoundingClientRect().top - top,
          }
        : null;
    });
  const original = await anchor();
  assert(original);
  await page.bringToFront();
  const reconnects = pages.map(() => 0);
  pages.forEach((tab, i) =>
    tab.on("request", (request) => {
      if (request.url().endsWith("/events")) reconnects[i]++;
    }),
  );
  const begin = Date.now(),
    interval = soak ? 600 : Math.max(5, Math.floor(seconds / 3));
  for (let i = 0; ; i = Math.min(seconds, i + interval)) {
    await wait(Math.max(0, begin + i * 1000 - Date.now()));
    const heaps = [],
      ticks = [];
    for (const [index, cdp] of sessions.entries()) {
      const p = pages[index];
      await p.keyboard.press("Shift"); // user activity, no submission
      assert.equal(await p.locator(".execution").count(), 1);
      assert.equal(await p.locator(".task-count").innerText(), "3 执行中");
      assert.equal(await p.locator(".error").count(), 0);
      assert((await p.locator('[role="listitem"]').count()) < 100);
      const [tick, fault] = await p.evaluate(() => [
        window.lastTick,
        window.streamFault,
      ]);
      assert(!fault, "duplicate, unordered or foreign output on tab " + index);
      assert(
        tick > (samples.at(-1)?.ticks[index] ?? 0),
        "stream stalled on tab " + index,
      );
      ticks.push(tick);
      await cdp.send("HeapProfiler.collectGarbage");
      heaps.push((await cdp.send("Runtime.getHeapUsage")).usedSize);
    }
    const result = once(child, "message", {
      signal: AbortSignal.timeout(5000),
    });
    child.send("heap");
    const [bff] = await result;
    const position = await anchor();
    assert.equal(position?.key, original.key, "reading row changed");
    const drift = Math.abs(position.offset - original.offset);
    assert(drift < 3, "reading position shifted by " + drift + "px");
    const sample = {
      elapsed: i,
      drift,
      reconnects: [...reconnects],
      measuredMs: Date.now() - begin,
      bff,
      browser: heaps.reduce((x, y) => x + y),
      tabs: heaps,
      ticks,
    };
    samples.push(sample);
    console.log(JSON.stringify(sample));
    if (i === seconds) break;
  }
  const latency = await page.evaluate(() => window.latency);
  console.log(
    JSON.stringify({
      deltaSamples: latency.length,
      deltaPaintP95: p95(latency),
    }),
  );
  assert(latency.length >= seconds && p95(latency) <= 150);
  assert.deepEqual(errors, []);
  if (soak) {
    const first = samples[0],
      last = samples.at(-1);
    assert(last.measuredMs >= soakSeconds * 1000 && samples.length >= 7);
    for (const key of ["browser", "bff"]) {
      const growth = last[key] / first[key] - 1;
      console.log(key + " heap growth: " + (growth * 100).toFixed(2) + "%");
      assert(last[key] <= first[key] * 1.2, key + " heap growth");
    }
  }
  for (const p of pages) {
    await p.getByTitle("停止", { exact: true }).click();
    await p.locator(".execution").waitFor({ state: "hidden" });
  }
  console.log(
    soak ? seconds + "s soak passed" : "short run passed; not a 2h soak",
  );
}
