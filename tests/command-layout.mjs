import assert from "node:assert/strict";
import { join } from "node:path";

export async function checkLayout(page, modal, surface, labels) {
  await modal.evaluate((el) =>
    Promise.all(el.getAnimations().map((a) => a.finished)),
  );
  // The visualViewport resize event can arrive after setViewportSize resolves.
  const resize = async (size) => {
    await page.setViewportSize(size);
    await page.waitForFunction(
      (height) =>
        document.documentElement.style.getPropertyValue("--visible-height") ===
        height + "px",
      size.height,
    );
  };
  const original = page.viewportSize();
  for (const width of [1280, 390, 320]) {
    await resize({ width, height: width === 320 ? 568 : 800 });
    await page.emulateMedia({ colorScheme: width === 390 ? "dark" : "light" });
    await page.evaluate(() => document.fonts.ready);
    const bounds = () =>
      modal.evaluate((el) => {
        const frame = (node) => {
          const { x, y, width, height } = node.getBoundingClientRect();
          return [x, y, width, height];
        };
        return [
          frame(el),
          ...Array.from(
            el.querySelectorAll(
              ".speed-settings > button, .status-toolbar, .status-tabs",
            ),
            frame,
          ),
        ];
      });
    const initial = await bounds();
    for (const [i, name] of labels.entries()) {
      await modal.getByRole("button", { name, exact: true }).click();
      assert.deepEqual(
        await bounds(),
        initial,
        surface + ": " + name + " at " + width,
      );
      assert(
        await modal.evaluate((el) =>
          [el, ...el.querySelectorAll(".status-body,.speed-hint")].every(
            (n) => n.scrollWidth <= n.clientWidth + 1,
          ),
        ),
      );
      if (process.env.BASELINE_DIR)
        await modal.screenshot({
          path: join(
            process.env.BASELINE_DIR,
            surface + "-" + width + "-" + i + ".png",
          ),
        });
    }
  }
  await resize(original);
  await page.emulateMedia({ colorScheme: "light" });
}
