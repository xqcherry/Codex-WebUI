import assert from "node:assert/strict";
import { localBrowser } from "./local-browser.mjs";

await localBrowser(
  async ({ page, link }) => {
    const button = (name) =>
      page.getByRole("button", { name, exact: typeof name === "string" });
    const choose = async (label, language) => {
      await button(label).click();
      await page.getByRole("option", { name: language, exact: true }).click();
    };
    const fresh = await page.context().browser().newPage({ locale: "zh-CN" });
    fresh.setDefaultTimeout(6000);
    await fresh.goto(new URL(link()).origin);
    await fresh.getByLabel("Access token").fill("invalid");
    await fresh.getByRole("button", { name: "Connect", exact: true }).click();
    await fresh.getByText("Invalid or expired access token").waitFor();
    await fresh.close();
    await page.getByLabel("Message", { exact: true }).fill("设置");
    await button(/^Settings/).click();
    const nav = page.getByRole("navigation", { name: "Settings categories" });
    for (const tab of await nav.getByRole("button").all()) {
      await tab.click();
      await page
        .getByRole("heading", { name: await tab.innerText(), exact: true })
        .first()
        .waitFor();
      assert.doesNotMatch(
        await page.locator(".settings-content").innerText(),
        /[\u4e00-\u9fff]/,
      );
    }
    await button("Appearance & Interaction").click();
    await page.setViewportSize({ width: 375, height: 760 });
    await choose("Language", "简体中文");
    await button("语言").waitFor();
    assert.equal(await page.locator("html").getAttribute("lang"), "zh-CN");
    await page.setViewportSize({ width: 1280, height: 860 });
    await page.keyboard.press("Escape");
    assert.equal(
      await page.getByLabel("消息", { exact: true }).inputValue(),
      "设置",
    );
    await page.reload();
    await button(/^设置/).click();
    await button("锁定并断开").click();
    await page.getByLabel("访问密钥").waitFor();
    await page.goto(link());
    await button(/^设置/).click();
    await button("外观与交互").click();
    await choose("语言", "English");
    await page.reload();
    await button(/^Settings/).waitFor();
    console.log(
      "English token, settings, mobile switching, draft, lock, re-login and persistence passed.",
    );
  },
  undefined,
  { locale: "zh-CN" },
  "en",
);
