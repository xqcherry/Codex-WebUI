import { localBrowser } from "./local-browser.mjs";
import assert from "node:assert/strict";
await localBrowser(async ({ page, l, click }) => {
  const button = (name) =>
    page.getByRole("button", { name, exact: true }).click();
  const box = page.getByLabel("消息", { exact: true });
  await box.fill("draft during CLI reload");
  const check = async () => {
    await button("关于与更新");
    await button("CLI 版本与更新");
    await button("检查已安装版本");
    await button("确认重载 CLI");
  };
  await page.getByRole("button", { name: /设置/ }).click();
  await button("开始登录");
  await page.getByText("取消登录").waitFor();
  await check();
  await page.getByText(/请先处理登录/).waitFor();
  await button("返回设置");
  await button("账号与模型");
  await button("取消登录");
  await page.getByText("开始登录").waitFor();
  await check();
  await l(".defaultsPanel")
    .getByText(/已重连 CLI .*进程代次 2/)
    .waitFor({ timeout: 24000 });
  await click("关闭");
  assert.equal(await box.inputValue(), "draft during CLI reload");
  await click("工作树与环境");
  console.log(
    "CLI compatibility probe, login interlock, verified new native generation and retained draft OK",
  );
});
