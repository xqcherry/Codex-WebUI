import assert from "node:assert/strict";
import { localBrowser } from "./local-browser.mjs";

await localBrowser(async ({ page, l }) => {
  const box = page.getByLabel("消息", { exact: true });
  const dialog = l("dialog[open]");
  await page.getByTitle("工作树与环境").waitFor();
  for (const name of ["pwd", "cwd", "status", "usage", "help", "warnings", "project"]) {
    await box.fill("/" + name);
    await box.press("Enter");
    await dialog.waitFor();
    const focused = await dialog.evaluate(el => el.querySelector(":focus")?.tagName);
    assert(["B", "INPUT", "TEXTAREA"].includes(focused), name + ": " + focused);
    if (name === "project") assert.equal(focused, "INPUT");
    await page.keyboard.press("Tab");
    assert(await dialog.evaluate(el => el.contains(document.activeElement)));
    await page.keyboard.press("Escape");
    await dialog.waitFor({state:"hidden"});
    assert(await box.evaluate(el => el === document.activeElement), name);
  }
  console.log("Command focus, Tab, Escape and return to composer OK");
});
