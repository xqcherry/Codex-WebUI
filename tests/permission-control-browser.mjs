import { localBrowser } from "./local-browser.mjs";
import assert from "node:assert/strict";
import { resolve } from "node:path";

for (const language of ["zh-CN", "en"]) {
  const en = language === "en";
  await localBrowser(
    async ({ page, l }) => {
      const button = (name) => page.getByRole("button", { name, exact: true });
      const plan = button(en ? "Plan mode" : "Plan 模式");
      const permissions = button(en ? "Permissions" : "权限");
      const panel = page.getByRole("dialog", {
        name: en ? "Permissions" : "权限",
        exact: true,
      });
      const shot = async (name) => {
        if (!process.env.BASELINE_DIR) return;
        await page.waitForTimeout(180);
        await page.screenshot({
          path: resolve(
            process.env.BASELINE_DIR,
            language + "-" + name + ".png",
          ),
        });
      };
      await permissions.click();
      await button(en ? "Ask for approval" : "请求审批").click();
      await panel.waitFor({ state: "hidden" });
      await shot("default");
      await plan.click();
      await shot("plan");
      await permissions.click();
      await panel.waitFor();
      await page.keyboard.press("ArrowDown");
      assert(
        await button(en ? "Approve for me" : "自动判断审批").evaluate(
          (el) => el === document.activeElement,
        ),
      );
      await page.keyboard.press("Escape");
      assert(await permissions.evaluate((el) => el === document.activeElement));
      await permissions.click();
      await panel.waitFor();
      await permissions.click();
      await panel.waitFor({ state: "hidden" });
      await permissions.click();
      await panel.waitFor();
      await l("textarea").click({ position: { x: 10, y: 8 } });
      await panel.waitFor({ state: "hidden" });
      assert(
        await l("textarea").evaluate((el) => el === document.activeElement),
      );
      for (const width of [1440, 1280, 768, 430, 390, 360, 320]) {
        const height = width >= 768 ? 900 : width === 320 ? 568 : 740;
        await page.setViewportSize({ width, height });
        await page.emulateMedia({
          colorScheme: width === 1280 || width === 390 ? "dark" : "light",
        });
        await permissions.click();
        await panel.waitFor();
        await shot("permissions-" + width);
        const rect = await panel.boundingBox();
        assert(
          rect &&
            rect.x >= 0 &&
            rect.y >= 0 &&
            rect.x + rect.width <= width + 1 &&
            rect.y + rect.height <= height + 1,
          JSON.stringify(rect),
        );
        const excess = await l(".editor footer").evaluate(
          (el) => el.scrollWidth - el.clientWidth,
        );
        assert(excess <= 1, width + ": footer overflow " + excess);
        await button(en ? "Full Access" : "完全访问").click();
        await shot("review-" + width);
        await page.keyboard.press("Escape");
        await panel.waitFor({ state: "hidden" });
        assert.equal(await plan.getAttribute("aria-pressed"), "true");
        assert.equal(
          await permissions.getAttribute("aria-description"),
          en ? "Ask for approval" : "请求审批",
        );
      }
      console.log(
        language,
        "Plan + permission controls, focus, dismissal, 320–1440px OK",
      );
    },
    undefined,
    { viewport: { width: 1440, height: 900 } },
    language,
  );
}
