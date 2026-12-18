import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { once } from "node:events";
import { createServer } from "node:http";
import { mkdir, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { localBrowser } from "./local-browser.mjs";

let reply;
const server = createServer(async (req, res) => {
  if (req.method !== "POST" || req.url !== "/v1/responses")
    return res.writeHead(404).end();
  for await (const _ of req) {
  }
  const id = "resp_links";
  res.writeHead(200, { "content-type": "text/event-stream" });
  for (const event of [
    { type: "response.created", response: { id } },
    {
      type: "response.output_item.done",
      output_index: 0,
      item: {
        type: "message",
        role: "assistant",
        id: "msg_links",
        status: "completed",
        content: [{ type: "output_text", text: reply }],
      },
    },
    { type: "response.completed", response: { id, status: "completed" } },
  ])
    res.write("data: " + JSON.stringify(event) + "\n\n");
  res.end();
});
await once(server.listen(0, "127.0.0.1"), "listening");

try {
  await localBrowser(
    async ({ page, cwd, l }) => {
      const errors = [];
      const calls = [];
      page.on("pageerror", (e) => errors.push(e.message));
      page.on("request", (req) => {
        if (req.url().endsWith("/files/preview"))
          calls.push(req.postDataJSON());
      });
      const reports = join(dirname(cwd), "reports");
      const input = page.getByLabel("消息", { exact: true });
      await input.fill("open the linked files");
      await input.press("Enter");
      const answer = l(".scroll article").filter({ hasText: "开发文档" });
      await answer.waitFor();
      await l(".execution").waitFor({ state: "hidden" });
      await input.fill("keep this draft");
      const sidebar = page.getByRole("complementary", { name: "文件和变更" });
      const click = (name) =>
        answer.getByRole("button", { name, exact: true }).click();
      const button = (name) =>
        sidebar.getByRole("button", { name, exact: true });
      const focused = (loc) =>
        loc.evaluate((el) => el === document.activeElement);
      const shot = async (name) => {
        if (process.env.PREVIEW_SHOTS)
          await page.screenshot({
            path: join(process.env.PREVIEW_SHOTS, name + ".png"),
          });
      };
      async function checkReadOnly() {
        await sidebar.getByText("只读预览", { exact: true }).waitFor();
        for (const action of [
          "编辑文件",
          "下载文件",
          "删除文件",
          "重命名或移动",
        ])
          assert.equal(await button(action).count(), 0);
      }
      await click("开发文档");
      await sidebar.getByRole("heading", { name: "开发计划" }).waitFor();
      await checkReadOnly();
      await shot("local-docs");
      await click("本地补丁");
      await sidebar.locator(".plus").filter({ hasText: "added" }).waitFor();
      await click(".env.example");
      await sidebar.locator("pre").filter({ hasText: "EXAMPLE=yes" }).waitFor();
      await checkReadOnly();
      await click("敏感文件");
      await sidebar
        .getByRole("alert")
        .filter({ hasText: "敏感配置" })
        .waitFor();
      assert.equal(await button("重试").count(), 0);
      assert.equal(await button("允许只读访问").count(), 0);
      await page.evaluate(() => window.dispatchEvent(new Event("focus")));
      await page.waitForTimeout(4200);
      assert.equal(calls.filter((r) => r.path === ".env").length, 1);
      await click("Git 配置");
      await sidebar
        .getByRole("alert")
        .filter({ hasText: "仅可预览 Git" })
        .waitFor();

      await click("报告");
      await button("允许只读访问").click();
      await button("确认只读授权").waitFor();
      assert(await focused(sidebar.locator(".preview-grant [role=status]")));
      await page.keyboard.press("Enter");
      await page.keyboard.press("Tab");
      assert(await focused(button("确认只读授权")));
      assert.equal(await sidebar.getByText("external text").count(), 0);
      const contained = (loc) =>
        loc.evaluate((el) => el.scrollWidth <= el.clientWidth + 1);
      assert(await contained(sidebar.locator(".preview-grant")));
      assert(await contained(sidebar.locator(".preview-notice")));
      await shot("grant");
      await button("取消").click();
      assert(await focused(button("允许只读访问")));
      await button("允许只读访问").click();
      await button("确认只读授权").click();
      await sidebar
        .locator('[data-linked-line="2"]')
        .filter({ hasText: "external text" })
        .waitFor();
      await checkReadOnly();
      await click("外部图片");
      await sidebar.getByRole("img").waitFor();
      await checkReadOnly();
      await click("二进制文件");
      await sidebar.getByText(/只读预览支持文本/).waitFor();
      await checkReadOnly();
      await click("报告");
      await sidebar
        .locator("pre")
        .filter({ hasText: "external text" })
        .waitFor();
      await page.getByRole("button", { name: /^设置/ }).click();
      const settings = page.getByRole("dialog", { name: "设置", exact: true });
      await settings
        .getByRole("button", { name: "项目与权限", exact: true })
        .click();
      await settings.getByText(reports, { exact: true }).waitFor();
      const close = settings.getByTitle("关闭", { exact: true });
      await close.press("Shift+Tab");
      assert(
        await settings.evaluate((el) => el.contains(document.activeElement)),
      );
      await page.keyboard.press("Tab");
      assert(await focused(close));
      assert.equal(
        await settings.locator(".settings-projects > li").count(),
        1,
      );
      await shot("folders");
      await settings.getByRole("button", { name: "撤销授权" }).click();
      await settings
        .getByText(reports, { exact: true })
        .waitFor({ state: "detached" });
      await page.keyboard.press("Escape");
      await button("允许只读访问").waitFor();
      assert.equal(await sidebar.locator("pre").count(), 0);
      await page.getByRole("button", { name: /^设置/ }).click();
      await settings
        .getByRole("button", { name: "项目与权限", exact: true })
        .click();
      const path = settings.getByLabel("只读目录绝对路径");
      await path.fill(reports);
      await path.press("Enter");
      const confirm = settings.getByRole("button", { name: "确认只读授权" });
      await confirm.waitFor();
      assert(await focused(settings.locator(".preview-grant [role=status]")));
      await page.keyboard.press("Tab");
      assert(await focused(confirm));
      await page.keyboard.press("Enter");
      await settings.getByRole("button", { name: "撤销授权" }).waitFor();
      assert(await focused(path));
      await page.keyboard.press("Escape");
      await sidebar
        .locator("pre")
        .filter({ hasText: "external text" })
        .waitFor();
      assert.equal(await input.inputValue(), "keep this draft");
      await page.getByTitle("关闭变更面板").click();
      await page.setViewportSize({ width: 320, height: 660 });
      await page.emulateMedia({ colorScheme: "dark" });
      await click("报告");
      await sidebar
        .locator('[data-linked-line="3"]')
        .filter({ hasText: "third line" })
        .waitFor();
      await checkReadOnly();
      assert(
        await sidebar.evaluate((el) => el.scrollWidth <= el.clientWidth + 1),
      );
      assert(await contained(sidebar.locator(".external-preview")));
      assert(await contained(sidebar.locator(":scope > .bar")));
      await shot("preview-mobile");
      assert.deepEqual(errors, []);
      console.log(
        "Sidebar: Git docs and patch, templates, protected paths without polling, confirm/revoke/regrant, images, line ranges and mobile OK",
      );
    },
    async ({ root, cwd, home }) => {
      const reports = join(root, "reports");
      const docs = join(cwd, ".git", "local-docs", "topic");
      execFileSync("/usr/bin/git", ["init", "-q"], {
        cwd,
        env: { HOME: root, PATH: "/usr/bin" },
      });
      await mkdir(docs, { recursive: true });
      await mkdir(reports);
      await writeFile(join(docs, "readme.md"), "# 开发计划\n");
      await writeFile(
        join(docs, "change.patch"),
        "--- a/a\n+++ b/a\n@@ -1 +1 @@\n-before\n+added\n",
      );
      await writeFile(join(cwd, ".env"), "SECRET=hidden");
      await writeFile(join(cwd, ".env.example"), "EXAMPLE=yes");
      await writeFile(
        join(reports, "result.txt"),
        "first line\nexternal text\nthird line",
      );
      await writeFile(join(reports, "binary.bin"), Buffer.from([0, 1, 2]));
      await writeFile(
        join(reports, "pixel.png"),
        Buffer.from(
          "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=",
          "base64",
        ),
      );
      reply = [
        "[开发文档](file://" + docs + "/readme.md)",
        "[本地补丁](.git/local-docs/./topic/change.patch)",
        "`.env.example`",
        "[敏感文件](.env)",
        "[Git 配置](.git/config)",
        "[报告](sandbox:" + reports + "/result.txt:2-3)",
        "[外部图片](" + reports + "/pixel.png)",
        "[二进制文件](" + reports + "/binary.bin)",
      ].join(" · ");
      await writeFile(
        join(home, "config.toml"),
        `
model_provider = "fixture"
sandbox_mode = "read-only"
approval_policy = "on-request"
[model_providers.fixture]
name = "Fixture"
base_url = "http://127.0.0.1:${server.address().port}/v1"
wire_api = "responses"
request_max_retries = 0
stream_max_retries = 0
`,
        { mode: 0o600 },
      );
    },
    { viewport: { width: 1440, height: 860 } },
  );
} finally {
  server.close();
}
