// Only the private service started by approvals.py.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { chromium, firefox } from "playwright";
import { chineseUI } from "../chinese-ui.mjs";
const { origin, code, project, prompts } = JSON.parse(readFileSync(0, "utf8"));
assert.match(origin, /^http:\/\/127\.0\.0\.1:\d+$/);
assert(!origin.endsWith(":43101"));
const browser =
  process.env.TEST_BROWSER === "firefox"
    ? await firefox.launch()
    : await chromium.launch({ executablePath: process.env.CHROMIUM });
try {
  const context = await browser.newContext();
  context.setDefaultTimeout(9000);
  const errors = [],
    answers = [],
    writes = [];
  context.on("weberror", (e) => errors.push(e.error().message));
  const gate = Promise.withResolvers();
  const delayed = Promise.withResolvers();
  const release = Promise.withResolvers();
  await context.route("**/*", async (route) => {
    const req = route.request(),
      url = new URL(req.url());
    if (url.origin !== origin) {
      errors.push("external request");
      return route.abort();
    }
    if (url.pathname === "/api/v1/action") writes.push(req.postDataJSON().text);
    if (url.pathname === "/api/v1/answer") {
      answers.push(req.postDataJSON());
      if (answers.length === 2) gate.resolve();
      await gate.promise;
      // Hold a genuine tab click until the next approval is visible.
      if (answers.length === 3 && !answers[2].approve) {
        delayed.resolve();
        await release.promise;
      }
    }
    return route.continue();
  });
  const first = await context.newPage();
  await chineseUI(first);
  await first.goto(origin);
  await first.locator("form input").fill(code);
  await first.locator("form button").click();
  await first.getByText("Local", { exact: true }).waitFor();
  await first.getByTitle("添加项目", { exact: true }).click();
  await first.getByText("手动输入路径", { exact: true }).click();
  await first.getByLabel("本机目录", { exact: true }).fill(project);
  await first.getByText("选择此文件夹", { exact: true }).click();
  await first.getByText("确认并添加", { exact: true }).click();
  await first.locator(".projectForm").waitFor({ state: "hidden" });
  async function start(index) {
    await first.getByLabel("消息", { exact: true }).fill(prompts[index]);
    const [resp] = await Promise.all([
      first.waitForResponse((r) => r.url().endsWith("/action")),
      first.getByTitle("发送", { exact: true }).click(),
    ]);
    const out = await resp.json();
    assert(resp.ok() && out.threadId && !out.failure);
    return out.threadId;
  }
  async function confirmCard(tab) {
    const card = tab.locator(".approval");
    await card.waitFor();
    assert((await card.locator("p").first().innerText()).includes(project));
    const command = await card.locator("pre").innerText();

    assert.equal(command, `/bin/bash -c "python3 -I -S -c 'print(19+23)'"`);
  }
  async function decide(tab, name) {
    const [resp] = await Promise.all([
      tab.waitForResponse((r) => r.url().endsWith("/answer")),
      tab
        .locator(".approval")
        .getByRole("button", { name, exact: true })
        .click(),
    ]);
    if (resp.status() === 200)
      await tab.locator(".approval").waitFor({ state: "hidden" });
    if (resp.status() === 409) {
      const { issue } = await resp.json();
      assert(
        ["operation.requestClosed", "operation.requestExpired"].includes(
          issue.code,
        ),
      );
      assert.equal(issue.recovery, "resolve");
    }
    return resp.status();
  }
  const tid = await start(0);
  await confirmCard(first);
  const [second] = await Promise.all([
    first.waitForEvent("popup"),
    first.evaluate(() => {
      window.open(location.href, "_blank");
    }),
  ]);
  await second.getByText("Local", { exact: true }).waitFor();
  await second.locator(".folder button[aria-expanded=false]").first().click();
  await second.locator("nav .thread").first().click();
  await confirmCard(second);
  assert.deepEqual(answers, []);
  const statuses = await Promise.all(
    [first, second].map((tab) => decide(tab, "拒绝")),
  );
  assert.deepEqual(statuses.sort(), [200, 409]);
  assert.equal(answers[0].key, answers[1].key);
  assert(answers.every((a) => a.approve === false));
  await first.getByText("Done math_0", { exact: true }).first().waitFor();
  await first.locator(".execution").waitFor({ state: "hidden" });
  console.error("two tabs rejected same request: 200 + 409");
  assert.equal(await start(1), tid);
  await Promise.all([first, second].map(confirmCard));
  const oldReject = decide(second, "拒绝");
  await Promise.race([
    delayed.promise,
    oldReject.then(() => assert.fail("missing delayed answer")),
  ]);
  assert.equal(await decide(first, "仅允许一次"), 200);
  await second.locator(".approval").waitFor({ state: "hidden" });
  await first.getByText("Done math_1", { exact: true }).first().waitFor();
  await first.locator(".execution").waitFor({ state: "hidden" });
  assert.equal(answers.length, 4);
  assert(answers[3].approve && answers[3].key !== answers[0].key);
  assert.equal(answers[3].key, answers[2].key);
  // A one-shot decision must not authorize even an identical later command.
  assert.equal(await start(2), tid);
  await Promise.all([first, second].map(confirmCard));
  assert.equal(answers.length, 4);
  release.resolve();
  assert.equal(await oldReject, 409);
  await Promise.all([first, second].map(confirmCard));
  console.error(
    "delayed prior decision rejected: 409; new request still pending",
  );
  assert.equal(await decide(second, "拒绝"), 200);
  await first.locator(".approval").waitFor({ state: "hidden" });
  await first.getByText("Done math_2", { exact: true }).first().waitFor();
  await first.locator(".execution").waitFor({ state: "hidden" });
  assert.equal(answers.length, 5);
  assert.equal(answers[4].approve, false);
  assert.equal(new Set(answers.map((a) => a.key)).size, 3);
  assert.deepEqual(writes, prompts);
  assert.deepEqual(errors, []);
  console.log(JSON.stringify(tid));
} finally {
  await browser.close();
}
