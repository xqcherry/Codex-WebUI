import assert from "node:assert/strict";
import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import { localBrowser } from "./local-browser.mjs";

await localBrowser(
  async ({ page, l }) => {
    const box = page.getByLabel("消息", { exact: true });
    await box.fill("/");
    assert.equal(await l(".slash button").count(), 54);
    for (const [width, height, colorScheme] of [
      [1280, 800, "light"],
      [390, 700, "dark"],
      [1280, 800, "dark"],
      [390, 700, "light"],
    ]) {
      await page.setViewportSize({ width, height });
      await page.emulateMedia({ colorScheme });
      for (const n of [
        "init",
        "import",
        "hooks",
        "experimental",
        "plugins",
        "memories",
        "title",
        "statusline",
        "presets",
        "automations",
        "theme",
      ]) {
        const editors = ["import", "title", "statusline", "presets"];
        if (
          (width === 390 ? colorScheme === "light" : colorScheme === "dark") &&
          !editors.includes(n)
        )
          continue;
        await box.fill("/" + n);
        await box.press("Enter");
        const dialog = l("dialog[open]").last();
        await dialog.waitFor();
        const ready = {
          init: ".init-guide code",
          import: ".import-providers",
          hooks: ".extensions-panel strong",
          experimental: ".experimental-panel .tool-search",
          plugins: ".plugin-catalog .tool-search",
          memories: ".memory-settings header",
          title: ".surface-preview",
          statusline: ".surface-preview",
          presets: ".preset-toolbar",
          automations: ".automations .tool-empty",
          theme: ".theme-cards",
        };
        await dialog.locator(ready[n]).first().waitFor();
        assert.equal(await dialog.getByRole("alert").count(), 0, n);
        assert(
          await dialog.evaluate((el) => {
            const r = el.getBoundingClientRect();
            const body = el.lastElementChild;
            return (
              r.left >= 0 &&
              r.right <= innerWidth &&
              r.bottom <= innerHeight &&
              body.scrollWidth <= body.clientWidth + 1
            );
          }),
          n + " " + width,
        );
        const button = (name) =>
          dialog.getByRole("button", { name, exact: true });
        if (editors.includes(n))
          assert.equal(await dialog.locator("select").count(), 0);
        if (n === "title" || n === "statusline") {
          const trigger = dialog.locator(".choice-trigger");
          await trigger.press("ArrowDown");
          const list = dialog.getByRole("listbox");
          await list.getByRole("option").first().waitFor();
          assert(
            await list.evaluate((el) => {
              const r = el.getBoundingClientRect();
              return (
                r.x >= 0 &&
                r.y >= 0 &&
                r.right <= innerWidth + 1 &&
                r.bottom <= innerHeight + 1
              );
            }),
          );
          await page.keyboard.press("Escape");
          await list.waitFor({ state: "hidden" });
          assert(await trigger.evaluate((el) => el === document.activeElement));
          if (n === "statusline")
            assert.equal(
              await dialog
                .locator(".panel-switch")
                .evaluate((el) => getComputedStyle(el).appearance),
              "none",
            );
        }
        if (n === "import") {
          await button("Cursor").click();
          assert.equal(
            await button("Cursor").getAttribute("aria-pressed"),
            "true",
          );
          assert.equal(
            await button("Claude Code").getAttribute("aria-pressed"),
            "false",
          );
        }
        if (n === "presets") {
          assert.equal(await dialog.locator(".preset-slots li").count(), 0);
          await button("新建预设").click();
          assert.equal(await dialog.locator(".slot-picker button").count(), 10);
          assert.equal(
            await button("选择槽位 1").getAttribute("aria-pressed"),
            "true",
          );
          assert(await button("预览变更").isDisabled());
          assert(
            await dialog
              .locator("form")
              .evaluate(
                (el) =>
                  el.scrollWidth <= el.clientWidth + 1 &&
                  el.parentElement.scrollWidth <=
                    el.parentElement.clientWidth + 1,
              ),
          );
        }
        if (n === "theme") {
          assert.equal(await dialog.locator(".theme-cards button").count(), 6);
          for (const part of [".source", "select"])
            assert(
              (await dialog.locator(part).boundingBox()).height >= 100,
              part,
            );
        }
        if (process.env.PANEL_SHOTS)
          await dialog.screenshot({
            path: join(
              process.env.PANEL_SHOTS,
              "n-" + n + width + colorScheme + ".png",
            ),
          });
        if (n === "presets") await button("取消").click();
        await page.keyboard.press("Escape");
        await dialog.waitFor({ state: "hidden" });
      }
    }
    console.log(
      "54 commands, 11 real panels: desktop and 390px, light/dark editors, keyboard popovers, custom slots and source cards OK",
    );
  },
  async ({ home }) =>
    writeFile(
      join(home, "config.toml"),
      'model_provider="fixture"\n[model_providers.fixture]\nname="Fixture"\nbase_url="http://127.0.0.1:1/v1"\nwire_api="responses"\n',
      { mode: 0o600 },
    ),
);
