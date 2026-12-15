import { localBrowser } from "./local-browser.mjs";
import assert from "node:assert/strict";
await localBrowser(async ({ page }) => {
  await page.getByText("登录 Codex · 历史仍可查看").click();
  const button = (name) => page.getByRole("button", { name, exact: true });
  await button("开始登录").click();
  const link = page.getByRole("link", { name: "继续前往 OpenAI 登录" });
  await link.waitFor();
  assert.equal(
    new URL(await link.getAttribute("href")).origin,
    "https://auth.openai.com",
  );
  await button("取消登录").click();
  await link.waitFor({ state: "detached" });
  await button("授权项目").click();
  assert(await page.locator("#settings-3").evaluate((el) => el.open));
  console.log(
    "native OAuth start/cancel and settings categories OK (no external sign-in)",
  );
});
