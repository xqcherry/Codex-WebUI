// Full window rectangles estimated from the official app changelog imagery.
// Capture only isolated local pages, never real accounts or project history.
import { localBrowser } from "./local-browser.mjs";
import assert from "node:assert/strict";
import { join } from "node:path";

await localBrowser(
  async ({ page, l }) => {
    const capture = async (name) => {
      if (process.env.BASELINE_DIR)
        await page.screenshot({
          path: join(process.env.BASELINE_DIR, name + ".png"),
        });
    };
    await page.setViewportSize({ width: 1333, height: 880 });
    await page.getByRole("heading", { name: /project.*开始新任务/ }).waitFor();
    const editor = l(".editor");
    const folder = l(".project-context button");
    await folder.waitFor();
    await page.getByText("登录 Codex · 历史仍可查看").waitFor();
    for (const colorScheme of ["light", "dark"]) {
      await page.emulateMedia({ colorScheme, reducedMotion: "reduce" });
      await page.evaluate(() => document.fonts.ready);
      const frame = await editor.boundingBox();
      const project = await folder.boundingBox();
      const side = await l('aside[data-panel="left"]').boundingBox();
      assert.equal(side.width, 264);
      assert(Math.abs(frame.x + frame.width / 2 - (1333 + side.width) / 2) < 2);
      assert(project.y >= frame.y + frame.height - 1);
      assert(Math.abs(frame.y + frame.height / 2 - 440) < 90);
      console.log(colorScheme, JSON.stringify({ frame, project }));
      await capture("new-chat-" + colorScheme);
    }
    await page.setViewportSize({ width: 1600, height: 1008 });
    await folder.click();
    await page.getByRole("dialog", { name: "选择项目" }).waitFor();
    await page.keyboard.press("Escape");
    await page.getByRole("button", { name: /设置/ }).click();
    const appearance = page.getByRole("button", { name: "外观与交互", exact: true });
    await appearance.click();
    const rail = page.getByRole("navigation", { name: "设置分类" });
    const section = page.getByRole("region", { name: "外观与交互", exact: true });
    const left = await rail.boundingBox(),
      right = await section.boundingBox();
    assert(left.x + left.width <= right.x);
    assert.equal(await appearance.getAttribute("aria-current"), "page");
    await capture("settings");
    await page.keyboard.press("Escape");
    const changes = page.getByTitle("变更", { exact: true });
    await changes.click();
    await page.getByTitle("关闭变更面板").click();
    assert(await changes.evaluate((el) => document.activeElement === el));
    await page.setViewportSize({ width: 320, height: 568 });
    await changes.click();
    await page.locator(".drawer.right button:focus").waitFor();
    await page.keyboard.press("Escape");
    await page.locator('[data-opener="right"]:focus').waitFor();
    await folder.waitFor();
    assert(
      await folder.evaluate(
        (el) => el.getBoundingClientRect().bottom <= innerHeight,
      ),
    );
    assert(await l("main").evaluate((el) => el.scrollWidth <= el.clientWidth));
    await capture("compact-project");
  },
  undefined,
  { deviceScaleFactor: 2 },
);
