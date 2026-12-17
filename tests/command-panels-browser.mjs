import assert from "node:assert/strict";
import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import { localBrowser } from "./local-browser.mjs";

await localBrowser(
  async ({ page, l }) => {
    const box = page.getByLabel("消息", { exact: true });
    await box.fill("/");
    assert.equal(await l(".slash button").count(), 54);
    for (const [width, height] of [
      [1280, 800],
      [390, 700],
    ]) {
      await page.setViewportSize({ width, height });
      await page.emulateMedia({ colorScheme: width < 500 ? "dark" : "light" });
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
        await box.fill("/" + n);
        await box.press("Enter");
        const dialog = l("dialog[open]").last();
        await dialog.waitFor();
        const ready = {
          init: ".init-guide code",
          import: ".project-import select",
          hooks: ".extensions-panel strong",
          experimental: ".experimental-panel .tool-search",
          plugins: ".plugin-catalog .tool-search",
          memories: ".memory-settings header",
          title: ".surface-preview",
          statusline: ".surface-preview",
          presets: ".preset-slots",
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
            path: join(process.env.PANEL_SHOTS, "n-" + n + width + ".png"),
          });
        await page.keyboard.press("Escape");
        await dialog.waitFor({ state: "hidden" });
      }
    }
    console.log(
      "54 commands, 11 real panels: desktop light and 390px dark bounds, code preview and list OK",
    );
  },
  async ({ home }) =>
    writeFile(
      join(home, "config.toml"),
      'model_provider="fixture"\n[model_providers.fixture]\nname="Fixture"\nbase_url="http://127.0.0.1:1/v1"\nwire_api="responses"\n',
      { mode: 0o600 },
    ),
);
