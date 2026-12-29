import { sampleMarkdown, checkMarkdown } from "./markdown-layout-browser.mjs";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { once } from "node:events";
import { createServer } from "node:http";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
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
    async ({ page, cwd, click }) => {
      await click("添加项目");
      await page.getByRole("button", { name: "other", exact: true }).click();
      await page
        .getByRole("button", { name: "选择此文件夹", exact: true })
        .click();
      await page
        .getByRole("button", { name: "确认并添加", exact: true })
        .click();
      await page.locator(".project-context button").first().click();
      await page
        .locator(".project-picker")
        .getByRole("button", { name: "project", exact: true })
        .click();
      const original = page.url();
      await page
        .getByLabel("消息", { exact: true })
        .fill("Verify linked project files.");
      await page.getByTitle("发送", { exact: true }).click();
      const answer = page
        .locator(".scroll article")
        .filter({ hasText: "开放文档" });
      const link = (name) => answer.getByRole("button", { name, exact: true });
      if (process.env.RESOURCE_LINK_BASELINE === "1") {
        const a = answer.getByRole("link", { name: "JSON 结果", exact: true });
        assert.equal(await a.getAttribute("target"), "_blank");
        assert.match(await a.getAttribute("href"), /^\/api\/v1\/files\?/);
        console.log("Previous reply opened the raw files URL in another tab");
        return;
      }
      await answer.waitFor();
      const initialPages = page.context().pages().length;
      const panel = page.getByRole("complementary", { name: "文件和变更" });
      assert.equal(await link("obj.value").count(), 0);
      const inline = answer.locator("code").filter({ hasText: "obj.value" });
      const tokens = answer.locator(".source .code-line span");
      await tokens.first().waitFor();
      for (const colorScheme of ["dark", "light"]) {
        await page.emulateMedia({ colorScheme });
        const style = (locator) =>
          locator.evaluate((el) => {
            const { fontWeight, color, backgroundColor } = getComputedStyle(el);
            return { fontWeight, color, backgroundColor };
          });
        const plain = await style(inline);
        const file = await style(link("script.txt:2").locator("code"));
        for (const item of [plain, file]) {
          assert.equal(item.fontWeight, "400");
          assert.notEqual(item.backgroundColor, "rgba(0, 0, 0, 0)");
        }
        assert.notEqual(plain.color, file.color);
        assert.notEqual(plain.backgroundColor, file.backgroundColor);
        assert(
          await tokens.evaluateAll((els) =>
            els.every((el) => getComputedStyle(el).fontWeight === "400"),
          ),
        );
        assert(
          await tokens.evaluateAll(
            (els) =>
              new Set(els.map((el) => getComputedStyle(el).color)).size >= 4,
          ),
        );
      }
      // Use a real paste in Firefox, where clipboard-read cannot be granted.
      if (process.env.TEST_BROWSER !== "firefox")
        await page
          .context()
          .grantPermissions(["clipboard-read", "clipboard-write"]);
      const copy = answer.getByTitle("复制代码");
      await copy.click();
      await copy.getByText("已复制").waitFor({ state: "attached" });
      const composer = page.getByLabel("消息", { exact: true });
      await composer.press("Control+v");
      assert(
        (await composer.inputValue()).includes(
          "const sum = (n: number) => n + 2;",
        ),
      );
      await composer.fill("");
      await link("script.txt:2").click();
      await panel
        .locator('[data-linked-line="2"]')
        .filter({ hasText: "new" })
        .waitFor();
      await panel
        .getByRole("button", { name: "编辑文件", exact: true })
        .click();
      await panel.getByLabel("文件内容").fill("first\nunsaved\nthird\n");
      await link("JSON 结果").click();
      await panel
        .locator(".preview pre")
        .locator(".code-line:has(span)")
        .filter({ hasText: '"value"' })
        .waitFor();
      assert.match(
        await panel.locator(".preview pre").innerText(),
        /\n\s*"value": 7/,
      );
      assert(
        await panel
          .locator(".preview pre, .preview pre span")
          .evaluateAll(
            (els) =>
              els.length > 0 &&
              els.every((el) => getComputedStyle(el).fontWeight === "400"),
          ),
      );
      const tabs = panel.locator(".file-tabs");
      const top = await page.locator(".scroll").evaluate((el) => el.scrollTop);
      await tabs.getByTitle("script.txt", { exact: true }).click();
      assert.equal(
        await panel.getByLabel("文件内容").inputValue(),
        "first\nunsaved\nthird\n",
      );
      await tabs.getByTitle("关闭 data.json").click();
      assert.equal(
        await tabs.getByTitle("data.json", { exact: true }).count(),
        0,
      );
      assert.equal(
        await page.locator(".scroll").evaluate((el) => el.scrollTop),
        top,
      );
      await link("开放文档").click();
      await panel.getByRole("heading", { name: "渲染后的标题" }).waitFor();
      const preview = panel.locator(".file-markdown");
      if (process.env.MD_SHOTS)
        await preview.screenshot({
          path: join(process.env.MD_SHOTS, "preview.png"),
        });
      await checkMarkdown(preview);
      await checkMarkdown(answer);
      assert.equal(await link("普通锚点").count(), 1);
      assert.equal(
        await preview
          .locator("a:not([data-footnote-ref],[data-footnote-backref])")
          .count(),
        0,
      );
      await panel
        .getByRole("button", { name: "查看源码", exact: true })
        .click();
      await panel.locator("pre").filter({ hasText: "渲染后的标题" }).waitFor();
      await link("项目图像").click();
      await panel.getByRole("img", { name: "pixel.png" }).waitFor();
      assert.equal(
        await panel
          .getByRole("img", { name: "pixel.png" })
          .evaluate((img) => img.naturalWidth),
        1,
      );
      await link("二进制结果").click();
      const downloaded = page.waitForEvent("download");
      await panel
        .getByRole("button", { name: "下载文件", exact: true })
        .click();
      const file = await downloaded;
      assert.equal(file.suggestedFilename(), "result.bin");
      assert.deepEqual(
        await readFile(await file.path()),
        Buffer.from([0, 1, 2, 3]),
      );
      await link("工作区差异").click();
      await panel.locator(".plus").filter({ hasText: "new" }).waitFor();
      await link("无结果").click();
      await panel.getByText(/文件或目录不存在/).waitFor();
      const retry = panel.getByRole("button", { name: "重试", exact: true });
      assert.equal(await retry.count(), 0);
      await writeFile(join(cwd, "missing.txt"), "now available");
      await link("代码第 2 行").click();
      await link("无结果").click();
      await panel.locator(".preview pre").getByText("now available").waitFor();
      await link("另一个授权项目").click();
      await panel.locator(".preview pre").getByText("second-project").waitFor();
      await panel
        .getByRole("button", { name: "返回当前项目文件", exact: true })
        .click();
      assert.equal(
        await panel
          .getByRole("button", { name: "返回当前项目文件", exact: true })
          .count(),
        0,
      );
      await link("项目外链接").click();
      await panel
        .getByRole("alert")
        .getByText(/不在可用的已授权项目内/)
        .waitFor();
      const grant = panel.getByRole("button", { name: "允许只读访问" });
      await grant.waitFor();
      await link("系统目录").click();
      await panel
        .getByRole("alert")
        .getByText(/请选择具体的非系统目录/)
        .waitFor();
      assert.equal(await grant.count(), 0);
      assert.equal(await retry.count(), 0);
      await link("非文件接口").click();
      await panel
        .getByRole("alert")
        .getByText(/不是可查看/)
        .waitFor();
      await link("代码第 2 行").click();
      assert.equal(
        await panel.getByLabel("文件内容").inputValue(),
        "first\nunsaved\nthird\n",
      );
      assert.equal(
        await readFile(join(cwd, "script.txt"), "utf8"),
        "first\nnew\nthird\n",
      );
      const external = answer.getByRole("link", {
        name: "外部网页",
        exact: true,
      });
      assert.equal(await external.getAttribute("target"), "_blank");
      assert.equal(
        await external.getAttribute("href"),
        "https://example.org/docs",
      );
      assert.equal(page.context().pages().length, initialPages);
      await page
        .context()
        .route("https://example.org/docs", (route) =>
          route.fulfill({ status: 200, body: "external" }),
        );
      const popup = page.context().waitForEvent("page");
      await external.click();
      const other = await popup;
      await other.waitForURL("https://example.org/docs");
      await other.close();
      assert.equal(page.url(), original);
      await click("关闭变更面板");

      await page.setViewportSize({ width: 390, height: 780 });
      await link("代码第 2 行").click();
      assert.match(await panel.getAttribute("class"), /drawer/);
      await click("关闭变更面板");
      assert.equal(
        await link("代码第 2 行").evaluate(
          (el) => el === document.activeElement,
        ),
        true,
      );
      console.log(
        "Reply links: code lines, Markdown, JSON, image, binary, diff, errors, drafts, and mobile drawer verified",
      );
    },
    async ({ root, cwd, home }) => {
      reply = [
        "`script.txt:2` · `obj.value` · `const x = 2`",
        "[代码第 2 行](script.txt#L2)",
        "[JSON 结果](/api/v1/files?mode=preview&path=data.json)",
        "[开放文档](file://" + cwd + "/notes.md)",
        "[项目图像](pixel.png)",
        "[二进制结果](sandbox:" + cwd + "/result.bin)",
        "[工作区差异](/api/v1/git?group=work&path=script.txt)",
        "[无结果](missing.txt)",
        "[另一个授权项目](file://" + root + "/other/output.txt)",
        "[项目外链接](file:///outside/reports/other.txt)",
        "[系统目录](file:///etc/ssl/report.txt)",
        "[非文件接口](/api/v1/preferences)",
        "[外部网页](https://example.org/docs)",
        "[普通锚点](#user-content-fn-1)",
        sampleMarkdown,
        "```ts\nconst sum = (n: number) => n + 2; // example\nconsole.log('result',sum(1));\n```",
      ].join("\n\n");
      const git = (...args) => execFileSync("git", args, { cwd });
      git("init", "--quiet");
      await writeFile(join(cwd, "script.txt"), "first\nold\nthird\n");
      git("add", "script.txt");
      await writeFile(join(cwd, "script.txt"), "first\nnew\nthird\n");
      await writeFile(join(cwd, "data.json"), '{"value":7}');
      await writeFile(
        join(cwd, "notes.md"),
        "# 渲染后的标题\n\n" + sampleMarkdown,
      );
      await writeFile(
        join(cwd, "pixel.png"),
        Buffer.from(
          "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jQc8AAAAASUVORK5CYII=",
          "base64",
        ),
      );
      await writeFile(join(cwd, "result.bin"), Buffer.from([0, 1, 2, 3]));
      await mkdir(join(root, "other"));
      await writeFile(join(root, "other", "output.txt"), "second-project\n");
      await writeFile(
        join(home, "config.toml"),
        `
model_provider = "offline"
[model_providers.offline]
name = "Isolated model"
base_url = "http://127.0.0.1:${server.address().port}/v1"
wire_api = "responses"
request_max_retries = 0
stream_max_retries = 0
`,
      );
    },
  );
} finally {
  server.close();
}
