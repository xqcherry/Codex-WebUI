// An authenticated loopback service, real preferences file and two separate
// tabs. No provider calls or simulated success responses.
import assert from "node:assert/strict";
import { chmod, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { localBrowser } from "./local-browser.mjs";

await localBrowser(async ({ page, home }) => {
  const [other] = await Promise.all([
    page.waitForEvent("popup"),
    page.getByTitle("新建窗口", { exact: true }).click(),
  ]);
  other.setDefaultTimeout(9000);
  const file = join(home, "webui", "preferences.json");
  const read = async () => JSON.parse(await readFile(file, "utf8"));
  const editor = (p) => p.getByRole("textbox", { name: "并发上限" });
  const button = (p, name) =>
    p.locator(".settings-content").getByRole("button", { name, exact: true });
  const save = (p) => button(p, "保存");
  const begin = async (p) => {
    await p.getByRole("button", { name: /^设置/ }).click();
    await button(p, "最大并发任务数").waitFor();
  };
  const custom = async (p, value) => {
    await button(p, "最大并发任务数").click();
    await p.getByRole("option", { name: "自定义" }).click();
    await editor(p).fill(value);
  };
  const write = async (p) => {
    const response = p.waitForResponse(
      (r) =>
        r.url().endsWith("/preferences") &&
        r.request().postDataJSON().maxConcurrentTasks !== undefined,
    );
    await save(p).click();
    return response;
  };
  const review = page.locator(".config-review");
  const requests = [];
  page.on("request", (r) => {
    if (
      r.url().endsWith("/preferences") &&
      r.postDataJSON().maxConcurrentTasks !== undefined
    )
      requests.push(r.postDataJSON());
  });
  try {
    await begin(page);
    await custom(page, "5");
    await begin(other);
    await custom(other, "7");
    assert.equal((await write(other)).status(), 200);
    assert.equal((await read()).value.maxConcurrentTasks, 7);
    assert.equal((await write(page)).status(), 409);
    await review.getByText(/当前值.*7/).waitFor();
    assert(await save(page).isDisabled());
    assert.equal(await editor(page).inputValue(), "5");
    // Closing the dialog cannot implicitly accept a new baseline.
    await page.keyboard.press("Escape");
    await page.getByRole("dialog").waitFor({ state: "hidden" });
    await begin(page);
    await review.getByText(/当前值.*7/).waitFor();
    assert.equal(await editor(page).inputValue(), "5");
    assert(await save(page).isDisabled());
    await button(page, "保留草稿并使用最新基线").click();
    assert.equal((await read()).value.maxConcurrentTasks, 7);
    assert.equal((await write(page)).status(), 200);
    assert.equal((await read()).value.maxConcurrentTasks, 5);
    assert.deepEqual(requests, [
      { maxConcurrentTasks: 5, expectedLimit: 0 },
      { maxConcurrentTasks: 5, expectedLimit: 7 },
    ]);
    // External file changes are checked too, including fields not touched
    // by this tab. Discard must adopt the disk value without writing it.
    await editor(page).fill("13");
    const external = await read();
    external.value.maxConcurrentTasks = 11;
    external.value.right = 456;
    const raw = JSON.stringify(external);
    await writeFile(file, raw);
    assert.equal((await write(page)).status(), 409);
    await review.getByText(/当前值.*11/).waitFor();
    assert.equal(await editor(page).inputValue(), "13");
    await button(page, "放弃草稿并采用当前值").click();
    assert.equal(await editor(page).inputValue(), "11");
    assert.equal(await readFile(file, "utf8"), raw);
    assert.equal(requests.length, 3);

    // An unsafe mode is not an external version to rebase, nor a transient
    // backend outage. Leave the original untouched and the draft in place.
    await editor(page).fill("17");
    await chmod(file, 0o644);
    try {
      const denied = await write(page);
      assert.equal(denied.status(), 403);
      assert.equal((await denied.json()).issue.code, "config.unsafeFile");
      await page
        .locator('[data-issue="config.unsafeFile"]')
        .getByRole("alert")
        .waitFor();
      assert.equal(await review.count(), 0);
      assert.equal(await editor(page).inputValue(), "17");
      assert.equal(await readFile(file, "utf8"), raw);
    } finally {
      await chmod(file, 0o600);
    }
    assert.equal(requests.length, 4);
    assert.equal((await write(page)).status(), 200);
    assert.equal((await read()).value.maxConcurrentTasks, 17);
    assert.equal(requests.length, 5);
    await page
      .locator('[data-issue="config.unsafeFile"]')
      .waitFor({ state: "hidden" });
    console.log(
      "Two tabs and external edits: explicit rebase, discard, stale version and permission protection, retained drafts OK",
    );
  } finally {
    await other.close();
  }
});
