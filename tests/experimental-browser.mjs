import assert from "node:assert/strict";
import { appendFile, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { localBrowser } from "./local-browser.mjs";

const original = [
  "# keep header",
  'model_provider = "fixture"',
  "[features]",
  "prevent_idle_sleep = false # keep inline",
  "analytics_plan_history = false",
  "[model_providers.fixture]",
  'name = "Fixture"',
  'base_url = "http://127.0.0.1:1/v1"',
  'wire_api = "responses"',
  "",
].join("\n");

await localBrowser(
  async ({ page, home, restart, l }) => {
    const path = join(home, "config.toml");
    const dialog = page.getByRole("dialog", { name: "实验选项", exact: true });
    const row = (key) =>
      dialog.locator(".experimental-row").filter({ hasText: key });
    const toggle = (key) => row(key).getByRole("checkbox");
    async function open() {
      const box = page.getByLabel("消息", { exact: true });
      await box.fill("/experimental");
      await l("#slash-experimental").waitFor();
      await box.press("Enter");
      await toggle("prevent_idle_sleep").waitFor();
    }
    const button = (name) => dialog.getByRole("button", { name, exact: true });
    const features = page.waitForResponse(r=>r.url().endsWith("/api/v1/experimental-features")).then(r=>r.json());
    await open();
    const seenNames = await dialog
      .locator(".experimental-row small:first-of-type")
      .allTextContents();
    assert.equal(seenNames.length, (await features).features.length);
    const search = dialog.getByLabel("搜索实验选项");
    await search.fill("prevent_idle_sleep");
    assert.equal(await dialog.locator(".experimental-row").count(), 1);
    await search.fill("");
    assert(
      !seenNames.some(
        (name) => name.startsWith("goals") || name.startsWith("fast_mode"),
      ),
    );
    assert.equal(await toggle("prevent_idle_sleep").isChecked(), false);
    await toggle("prevent_idle_sleep").check();
    await toggle("analytics_plan_history").check();
    await button("预览更改").click();
    await dialog.getByText("确认实验选项", { exact: true }).waitFor();
    assert.equal(await readFile(path, "utf8"), original);
    await button("返回编辑").click();
    assert.equal(await toggle("prevent_idle_sleep").isChecked(), true);
    await button("预览更改").click();
    await button("确认保存").click();
    await dialog.getByText("实验选项已保存并核对", { exact: true }).waitFor();
    await toggle("prevent_idle_sleep").waitFor();
    assert.equal(await toggle("prevent_idle_sleep").isChecked(), true);
    const saved = original
      .replace("prevent_idle_sleep = false", "prevent_idle_sleep = true")
      .replace(
        "analytics_plan_history = false",
        "analytics_plan_history = true",
      );
    assert.equal(await readFile(path, "utf8"), saved);

    // A change between preview and commit must be preserved verbatim.
    await toggle("prevent_idle_sleep").uncheck();
    await button("预览更改").click();
    await dialog.getByText("确认实验选项", { exact: true }).waitFor();
    await appendFile(path, "# external edit\n");
    await button("确认保存").click();
    await dialog
      .getByText("实验选项已变化，请重新读取", { exact: true })
      .waitFor();
    assert.equal(await readFile(path, "utf8"), saved + "# external edit\n");
    await restart();
    await open();
    assert.equal(await toggle("prevent_idle_sleep").isChecked(), true);
    assert.equal(await toggle("analytics_plan_history").isChecked(), true);
    await toggle("prevent_idle_sleep").uncheck();
    await button("预览更改").click();
    await button("确认保存").click();
    await dialog.getByText("实验选项已保存并核对", { exact: true }).waitFor();
    await toggle("prevent_idle_sleep").waitFor();
    assert.equal(await toggle("prevent_idle_sleep").isChecked(), false);
    assert.equal(
      await readFile(path, "utf8"),
      saved.replace("prevent_idle_sleep = true", "prevent_idle_sleep = false") +
        "# external edit\n",
    );
    console.log(
      "Native experimental menu: beta-only, multi-toggle preview/save, stale conflict, restart persistence and disable OK",
    );
  },
  async ({ home }) =>
    writeFile(join(home, "config.toml"), original, { mode: 0o600 }),
);
