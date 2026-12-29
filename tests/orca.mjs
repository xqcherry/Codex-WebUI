// Observe the real Orca speech generator, not Chrome's accessibility tree.
// Run only via tests/orca.sh; synthesis and audio output are disabled.
import { createIssue } from "../packages/protocol/src/issues.mts";
import { chineseUI } from "./chinese-ui.mjs";
import { readFile } from "node:fs/promises";
import assert from "node:assert/strict";
import { setTimeout as delay } from "node:timers/promises";
import { chromium } from "playwright";

const log = process.env.HOME + "/orca.log";
assert.equal(process.env.HOME, process.env.XDG_RUNTIME_DIR);
if (process.argv[2] === "--check") {
  const speech = (await readFile(log, "utf8"))
    .split("\n")
    .filter((line) => line.includes("SPEECH OUTPUT:"));
  let start = 0;
  for (const label of [
    "访问密钥",
    "消息",
    "搜索对话与命令",
    "消息",
    "允许执行命令",
    "拒绝",
    "仅允许一次",
    "打开代理设置",
    "代理要求认证",
  ]) {
    const i = speech.findIndex(
      (line, index) => index >= start && line.includes(label),
    );
    assert(i >= 0, "missing or out of order: " + label);
    console.log(speech[i].split("SPEECH OUTPUT:")[1].split(" {")[0].trim());
    start = i + 1;
  }
  console.log("Orca generated speech in expected order; synthesis disabled");
  process.exit(0);
}
const { app, appUrl, emit, writes, cwd, thread } =
  await import("./workspace-fixture.mjs");
const browser = await chromium.launch({
  headless: false,
  executablePath: process.env.CHROMIUM,
  args: ["--force-renderer-accessibility=complete"],
});
try {
  const page = await browser.newPage();
  const errors = [];
  page.setDefaultTimeout(6000);
  page.on("pageerror", (err) => errors.push(err.message));
  await page.route("**/*", (route) => {
    if (new URL(route.request().url()).origin === appUrl)
      return route.continue();
    errors.push("external resource");
    return route.abort();
  });
  async function focusStep(locator, action) {
    await action();
    await locator.waitFor();
    assert(await locator.evaluate((el) => el === document.activeElement));
    await delay(400);
  }
  await chineseUI(page);
  await page.goto(appUrl);
  await page.bringToFront();
  await delay(800);
  await page.locator("form input").fill("fixture");
  await page.keyboard.press("Enter");
  await page.locator(".folder button[aria-expanded=false]").first().click();
  await page.locator("nav .thread").first().click();
  await page.locator("article h3").waitFor();
  const input = page.getByLabel("消息", { exact: true });
  await focusStep(input, () => input.focus());
  await focusStep(page.getByLabel("搜索对话与命令"), () =>
    page.keyboard.press("Control+k"),
  );
  await focusStep(input, () => page.keyboard.press("Escape"));
  emit("request", {
    kind: "command",
    key: "demo",
    params: { threadId: thread.id, cwd, command: "echo demo" },
  });
  const decline = page.getByRole("button", { name: "拒绝", exact: true });
  await focusStep(decline, () => decline.focus());
  await focusStep(page.getByRole("button", { name: "仅允许一次" }), () =>
    page.keyboard.press("Tab"),
  );
  emit("resolved", "demo");
  await decline.waitFor({ state: "hidden" });
  await focusStep(input, () => input.focus());
  emit("run", {
    threadId: thread.id,
    turnId: "failure",
    cwd,
    items: [],
    issue: createIssue("proxy.auth"),
  });
  await page.locator(".turn-issue").getByRole("alert").waitFor();
  // Do not steal focus from the draft. The recovery button must carry
  // the cause as a description, even if live announcements are muted.
  assert(await input.evaluate((el) => el === document.activeElement));
  await delay(600);
  const proxy = page.getByRole("button", { name: "打开代理设置" });
  await focusStep(proxy, () => proxy.focus());
  assert.deepEqual(writes, []);
  assert.deepEqual(errors, []);
  console.log("Browser focus, approval and error recovery traversal OK; no writes");
} finally {
  await browser.close();
  await app.close();
}
