import assert from "node:assert/strict";
import { localBrowser } from "./local-browser.mjs";
await localBrowser(async ({ page, link, restart }) => {
  const url = link(),
    origin = new URL(url).origin;
  const ready = async (p) => {
    await p.locator("main").waitFor();
    assert.equal(p.url(), origin + "/");
  };
  await ready(page);
  await page.goto(url);
  await ready(page);
  const storageState = await page.context().storageState();
  assert(
    storageState.cookies.some(
      (c) =>
        c.httpOnly &&
        c.sameSite === "Strict" &&
        c.expires > Date.now() / 1000 + 29 * 86400,
    ),
  );
  const isolated = await page
    .context()
    .browser()
    .newPage({ storageState: { cookies: storageState.cookies, origins: [] } });
  await isolated.goto(origin);
  await isolated.getByLabel("Access token").waitFor({ timeout: 5000 });
  assert(
    await isolated
      .getByRole("heading", { name: "Connect to Codex" })
      .evaluate((el) => {
        const icon = el.querySelector("svg").getBoundingClientRect();
        const text = document.createRange();
        text.selectNode(el.lastChild);
        const label = text.getBoundingClientRect();
        return (
          icon.right <= label.left &&
          Math.abs(icon.y + icon.height / 2 - label.y - label.height / 2) <= 2
        );
      }),
  );

  await isolated.close();
  await restart();
  await ready(page);
  assert(link() === url);
  const fresh = await page.context().browser().newPage({ storageState });
  fresh.setDefaultTimeout(8000);
  await fresh.goto(origin);
  await ready(fresh);
  const next = link(true);
  assert(next !== url);
  await fresh.reload();
  await fresh.getByLabel("访问密钥").waitFor();
  await fresh.goto(url);
  await fresh.getByText("访问密钥无效或已过期").waitFor();
  await fresh
    .getByLabel("访问密钥")
    .fill(new URL(next).searchParams.get("token"));
  await fresh.getByRole("button", { name: "连接", exact: true }).click();
  await ready(fresh);
  await fresh.getByRole("button", { name: /^设置/ }).click();
  await fresh.getByRole("button", { name: "锁定并断开" }).click();
  await fresh.getByLabel("访问密钥").waitFor();
  await fresh.reload();
  await fresh.getByLabel("访问密钥").waitFor();
  await fresh.close();
  console.log(
    "Token link, URL cleanup, BFF restart, new browser context, rotation and manual login OK",
  );
});
