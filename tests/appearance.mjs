import { chromium } from "playwright";
import assert from "node:assert/strict";
import { app, appUrl } from "./workspace-fixture.mjs";

const browser = await chromium.launch({ executablePath: process.env.CHROMIUM });
try {
  const page = await browser.newPage({
    viewport: { width: 1200, height: 780 },
    colorScheme: "light",
    reducedMotion: "reduce",
  });
  page.setDefaultTimeout(3500);
  const el = (selector) => page.locator(selector).first();
  await page.goto(appUrl);
  await el("form input").fill("fixture");
  await el("form button").click();
  await el(".folder button").waitFor();
  const editor = el(".editor");
  const center = async () => {
    const box = await editor.boundingBox(),
      main = await el("main").boundingBox();
    assert(Math.abs(box.x + box.width / 2 - main.x - main.width / 2) < 2);
    assert(Math.abs(box.y + box.height / 2 - main.height / 2) < 60);
  };
  await center();
  await el(".folder button").click();
  await el("nav .thread").click();
  await el("article").waitFor();
  const metrics = (selector) =>
    el(selector).evaluate((node) => {
      const s = getComputedStyle(node);
      return [s.fontSize, s.lineHeight];
    });
  assert.deepEqual(await metrics("article p"), ["15px", "24px"]);
  assert.deepEqual(await metrics("nav .thread"), ["13px", "20px"]);
  const toggle = async (name) => {
    await page.getByRole("group", { name: "主题" }).getByText(name).click();
  };
  const palette = async (expected) => {
    await page.waitForFunction((color) => {
      const meta = Array.from(
        document.querySelectorAll("meta[name=theme-color]"),
      ).find((node) => !node.media || matchMedia(node.media).matches);
      return (
        meta?.content === color &&
        getComputedStyle(document.documentElement).backgroundColor === color
      );
    }, expected);
  };
  const dark = "rgb(32, 32, 32)",
    light = "rgb(255, 255, 255)";
  await page.getByRole("button", { name: /设置/ }).click();
  await toggle("深色");
  await palette(dark);
  await page.emulateMedia({ colorScheme: "dark" });
  await toggle("浅色");
  await palette(light);
  await toggle("跟随系统");
  await palette(dark);
  await page.emulateMedia({ colorScheme: "light" });
  await palette(light);
  await page.keyboard.press("Escape");
  assert.equal(
    await el(".editor").evaluate(
      (node) => getComputedStyle(node).transitionDuration,
    ),
    "0s",
  );
  console.log("center, typography, forced and system theme, reduced motion OK");
} finally {
  await browser.close();
  await app.close();
}
