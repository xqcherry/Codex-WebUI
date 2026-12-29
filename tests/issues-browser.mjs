// Built Web UI over the shared synthetic workspace; no account, network model,
// or real repository. Exercise the DOM, streamed notices and actual fetch path.
import assert from "node:assert/strict";
import { mkdir } from "node:fs/promises";
import { join } from "node:path";
import { chromium, firefox } from "playwright";
import { createIssue, recovering } from "../packages/protocol/src/issues.mts";
import {
  app,
  appUrl,
  emit,
  writes,
  cwd,
  thread,
} from "./workspace-fixture.mjs";

const engine = process.env.TEST_BROWSER === "firefox" ? "firefox" : "chromium";
const browser =
  engine === "firefox"
    ? await firefox.launch()
    : await chromium.launch({ executablePath: process.env.CHROMIUM });
const captures = process.env.ISSUE_SCREENSHOTS;
if (captures) await mkdir(captures, { recursive: true });
const draft = "Unsent draft 216";
const privateText = "PRIVATE upstream details";
const errors = [];
const history = [
  {
    id: "previous",
    status: "completed",
    items: [
      { type: "agentMessage", id: "known", text: "Last confirmed answer" },
    ],
  },
];

async function check(locale, theme) {
  const page = await browser.newPage({
    viewport: { width: 1250, height: 810 },
    colorScheme: theme,
  });
  const zh = locale === "zh-CN";
  const local = (cn, en) => (zh ? cn : en);
  const l = (s) => page.locator(s);
  page.setDefaultTimeout(7500);
  page.on("pageerror", (e) => errors.push(e.message));
  page.on("console", (m) => {
    if (m.text().includes(privateText))
      errors.push("raw upstream error in console");
  });
  await page.addInitScript((language) => {
    localStorage.setItem("webui-language", language);
    Object.defineProperty(navigator, "clipboard", {
      configurable: true,
      value: {
        writeText: async (text) => {
          window.copied = text;
        },
      },
    });
  }, locale);
  async function capture(name) {
    assert(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth + 1,
      ),
      name + " overflow",
    );
    assert.deepEqual(
      await l(".issue-view").evaluateAll((nodes) =>
        nodes
          .filter((el) => el.offsetWidth && el.scrollWidth > el.clientWidth + 2)
          .map((el) => el.dataset.issue),
      ),
      [],
      name + " issue overflow",
    );
    assert.equal(
      await page
        .getByRole("button", {
          name: /^(刷新|重新读取|重新加载|重新搜索|重试|Reload|Refresh|Retry)$/i,
        })
        .count(),
      0,
    );
    assert(!(await l("body").innerText()).includes(privateText));
    if (captures)
      await page.screenshot({
        animations: "disabled",
        path: join(captures, [engine, locale, theme, name].join("-") + ".png"),
      });
  }
  let mode = "normal",
    attempts = [],
    restored = 0;
  const fatal = createIssue("proxy.auth");
  const run = {
    threadId: thread.id,
    turnId: "active",
    cwd,
    policy: "on-request",
    sandbox: "readOnly",
    startedAtMs: Date.now() - 45000,
    items: [{ id: "reply", type: "agentMessage", text: "Partial response" }],
  };
  await page.route("**/*", async (route) => {
    const url = new URL(route.request().url());
    if (url.origin !== appUrl) {
      errors.push("unexpected external request");
      return route.abort();
    }
    if (url.pathname.endsWith("/network"))
      return route.fulfill({
        json: {
          config: { mode: "auto" },
          version: "1",
          source: "none",
          online: true,
          pending: false,
          locked: false,
        },
      });
    if (!url.pathname.endsWith("/history")) return route.continue();
    if (mode === "fail" || mode === "cancel") {
      attempts.push(Date.now());
      return route.fulfill({
        status: 503,
        headers: {
          "Retry-After":
            mode === "cancel" ? "2" : attempts.length === 1 ? "1" : "0",
        },
        json: {
          error: privateText,
          issue: {
            ...createIssue("connection.unavailable"),
            trace: privateText,
          },
        },
      });
    }
    const turns = [...history];
    if (mode === "saved")
      turns.push({
        id: run.turnId,
        status: "failed",
        items: run.items,
        error: { ...fatal, message: privateText },
      });
    if (mode === "restored") restored++;
    return route.fulfill({ json: { thread, turns, nextCursor: null } });
  });
  const box = page.getByRole("textbox", {
    name: local("消息", "Message"),
    exact: true,
  });
  const answer = page.getByText("Last confirmed answer", { exact: true });
  const issue = l('[data-issue="connection.unavailable"]');
  try {
    await page.goto(appUrl + "?token=fixture");
    await box.waitFor();
    await l(".folder button[aria-expanded=false]").first().click();
    await l("nav .thread").first().click();
    await answer.waitFor();
    await box.fill(draft);
    // Retry-After overrides local jitter. Only the first three failures are
    // transient; exhausting them must stop timers and retain the old answer.
    mode = "fail";
    emit("refresh", thread.id);
    const progress = issue.getByRole("status");
    await progress.waitFor();
    assert.match(await progress.innerText(), zh ? /正在重试/ : /Retrying/);
    assert(await answer.isVisible());
    await issue.getByRole("alert").waitFor();
    assert.equal(attempts.length, 4);
    assert(attempts[1] - attempts[0] >= 900);
    await page.evaluate(() => window.dispatchEvent(new Event("focus")));
    await page.waitForTimeout(350);
    assert.equal(attempts.length, 4);
    assert.equal(await box.inputValue(), draft);
    assert(await answer.isVisible());
    const details = issue.getByRole("button", {
      name: local("诊断详情", "Diagnostic details"),
    });
    assert.equal(
      await details.getAttribute("aria-describedby"),
      await issue.getByRole("alert").getAttribute("id"),
    );
    await details.focus();
    await page.keyboard.press("Enter");
    assert.equal(await details.getAttribute("aria-expanded"), "true");
    await page.keyboard.press("Tab");
    const copy = issue.getByRole("button", {
      name: local("复制诊断信息", "Copy diagnostic information"),
    });
    assert(await copy.evaluate((el) => document.activeElement === el));
    await page.keyboard.press("Enter");
    await issue
      .getByRole("button", { name: local("已复制", "Copied") })
      .waitFor();
    const copied = await page.evaluate(() => window.copied);
    assert.equal(copied, await issue.locator("code").textContent());
    const diagnostic = JSON.parse(copied);
    assert.equal(diagnostic.code, "connection.unavailable");
    assert.equal(diagnostic.attempts, 3);
    assert.equal(diagnostic.outcome, "failed");
    assert(!copied.includes(privateText));
    await capture("diagnostic");
    await page.setViewportSize({ width: 360, height: 730 });
    await capture("diagnostic-mobile");

    // Exercise browser connectivity independently of the CLI state. Keep
    // the fixture stream open, as can happen behind a buffering intermediary.
    const connectivity = (online) =>
      page.evaluate((up) => {
        Object.defineProperty(navigator, "onLine", {
          configurable: true,
          value: up,
        });
        window.dispatchEvent(new Event(up ? "online" : "offline"));
      }, online);
    await connectivity(false);
    await l('.workspace-issue[data-issue="connection.offline"]').waitFor();
    assert.equal(await issue.count(), 0);
    assert.equal(await l(".workspace-issue").count(), 1);
    await capture("offline-mobile");
    mode = "restored";
    await connectivity(true);
    await l(".workspace-issue").waitFor({ state: "hidden" });
    await issue.waitFor({ state: "hidden" });
    assert.equal(restored, 1);
    assert.equal(await box.inputValue(), draft);
    await answer.waitFor();

    // Only the explicit recovery marker ends a native retry. Late deltas,
    // ordinary metadata and new snapshots never clear a terminal failure.
    emit("run", run);
    await l(".execution")
      .getByText(zh ? /等待输出/ : /Waiting for output/)
      .waitFor();
    emit("run", {
      ...run,
      issue: recovering(createIssue("provider.timeout"), "native"),
    });
    const retry = l('.turn-issue[data-issue="provider.timeout"]');
    await retry.getByRole("status").waitFor();
    assert.equal(await retry.getByRole("button").count(), 0);
    emit("run", {
      ...run,
      items: [
        ...run.items,
        { id: "more", type: "agentMessage", text: "Metadata only" },
      ],
    });
    await page.getByText("Metadata only", { exact: true }).waitFor();
    assert.equal(await retry.count(), 1);
    emit("run", {
      ...run,
      issue: null,
      items: [{ ...run.items[0], text: "New model output" }],
    });
    await page.getByText("New model output", { exact: true }).waitFor();
    assert.equal(await retry.count(), 0);
    emit("run", { ...run, issue: fatal });
    const problem = l('.turn-issue[data-issue="proxy.auth"]');
    await problem.getByRole("alert").waitFor();
    emit("run", { ...run, issue: null });
    emit("delta", {
      threadId: thread.id,
      turnId: run.turnId,
      itemId: "reply",
      k: "text",
      delta: " (late)",
    });
    await page.getByText("Partial response (late)", { exact: true }).waitFor();
    assert.equal(await problem.count(), 1);
    assert.equal(await l(".execution").count(), 0);
    assert.equal(
      await page.getByTitle(local("停止", "Stop"), { exact: true }).count(),
      0,
    );
    assert(await l(".editor .solid.round").isDisabled());
    assert.match(
      await l("header .task-count").innerText(),
      zh ? /执行失败/ : /Execution failed/,
    );
    const fix = problem.getByRole("button", {
      name: local("打开代理设置", "Open proxy settings"),
    });
    await fix.waitFor();
    const causeId = await problem.getByRole("alert").getAttribute("id");
    assert(causeId);
    assert.equal(await fix.getAttribute("aria-describedby"), causeId);
    await capture("fatal-mobile");
    mode = "saved";
    emit("done", {
      threadId: thread.id,
      turnId: run.turnId,
      cwd,
      status: "failed",
      issue: fatal,
    });
    await page.getByText("Partial response", { exact: true }).waitFor();
    await fix.waitFor();
    assert.equal(await problem.count(), 1);
    assert.equal(await box.inputValue(), draft);
    await fix.click();
    await l(".network-settings .proxy-state").waitFor();
    await connectivity(false);
    await l(
      'dialog .workspace-issue[data-issue="connection.offline"]',
    ).waitFor();
    assert.equal(await l(".workspace-issue").count(), 1);
    await capture("offline-dialog");
    await connectivity(true);
    await l(".workspace-issue").waitFor({ state: "hidden" });
    await page.keyboard.press("Escape");
    await l(".network-settings").waitFor({ state: "hidden" });
    await page.setViewportSize({ width: 1250, height: 810 });
    await capture("history");
    // Superseding the selected resource cancels a scheduled retry as well.
    mode = "cancel";
    emit("refresh", thread.id);
    await progress.waitFor();
    const calls = attempts.length;
    const expand = page.getByTitle(local("展开侧栏", "Expand sidebar"), {
      exact: true,
    });
    if (await expand.isVisible()) await expand.click();
    await page
      .getByRole("button", { name: local("新对话", "New chat"), exact: true })
      .first()
      .click();
    await issue.waitFor({ state: "hidden" });
    await page.waitForTimeout(2150);
    assert.equal(attempts.length, calls);
    assert.deepEqual(writes, []);
    console.log(
      engine,
      locale,
      theme,
      "bounded reads, copy, offline recovery, native failure, history, cancellation OK",
    );
  } catch (error) {
    if (captures)
      await page.screenshot({ path: join(captures, engine + "-failed.png") });
    throw error;
  } finally {
    await page.close();
  }
}

try {
  await check("zh-CN", "light");
  await check("en", "dark");
  assert.deepEqual(errors, []);
} finally {
  await browser.close();
  await app.close();
}
