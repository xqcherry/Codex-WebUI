// Render the real app against a disposable repository and loopback model.
// No production Codex credentials, project paths, or conversations are read.
import { execFileSync } from "node:child_process";
import { once } from "node:events";
import { mkdir, writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import { join, resolve } from "node:path";
import { localBrowser } from "./local-browser.mjs";

const out = resolve(process.argv[2] || "docs/screenshots");
const answer = [
  "已检查阅读进度计算。空文档会导致除以零；建议在计算百分比前处理边界情况。",
  "",
  "### 建议修改",
  "",
  "- 空文档返回 0%。",
  "- 将进度限制在 0–100%，避免滚动回弹产生无效值。",
  "- 补测空文档、负偏移和超过文档末尾的偏移。",
  "",
  "可以在 [progress.ts](progress.ts#L2) 查看实现。",
].join("\n");
const model = createServer(async (req, res) => {
  if (req.url !== "/v1/responses" || req.method !== "POST") {
    res.writeHead(404).end();
    return;
  }
  for await (const _ of req) {
    // The response is a fixed example for the public screenshot.
  }
  const id = "resp_public_example";
  res.writeHead(200, { "content-type": "text/event-stream" });
  for (const event of [
    { type: "response.created", response: { id } },
    {
      type: "response.output_item.done",
      item: {
        type: "message",
        id: "msg_public_example",
        role: "assistant",
        content: [{ type: "output_text", text: answer }],
      },
    },
    { type: "response.completed", response: { id, status: "completed" } },
  ]) {
    res.write("data: " + JSON.stringify(event) + "\n\n");
  }
  res.end();
});
await mkdir(out, { recursive: true });
await once(model.listen(0, "127.0.0.1"), "listening");
try {
  await localBrowser(
    async ({ page, l, click }) => {
      const capture = async (name) => {
        await page.evaluate(() => document.fonts.ready);
        await page.screenshot({
          path: join(out, name + ".png"),
          animations: "disabled",
        });
      };
      await page
        .getByLabel("消息", { exact: true })
        .fill("检查阅读进度的计算逻辑，列出需要覆盖的边界情况。");
      await click("发送");
      await l(".scroll article")
        .getByText("建议修改", { exact: true })
        .waitFor();
      await l(".execution").waitFor({ state: "hidden" });
      await capture("workspace");
      await click("变更");
      await page.getByRole("button", { name: "Git", exact: true }).click();
      await click("progress.ts");
      await l(".patch .plus").filter({ hasText: "Math.min" }).waitFor();
      await capture("review");
      console.log("Captured workspace and Git diff from isolated Chromium.");
    },
    async ({ root, cwd, home }) => {
      const git = (...args) =>
        execFileSync("/usr/bin/git", args, {
          cwd,
          env: { HOME: root, GIT_CONFIG_NOSYSTEM: "1" },
        });
      git("init", "-qb", "main");
      const original = [
        "export function readingProgress(offset: number, length: number) {",
        "  return Math.round((offset / length) * 100);",
        "}",
        "",
      ].join("\n");
      const file = join(cwd, "progress.ts");
      await writeFile(file, original);
      git("add", "progress.ts");
      git(
        "-c",
        "user.name=Example",
        "-c",
        "user.email=example@example.invalid",
        "commit",
        "-qm",
        "Add reading progress",
      );
      await writeFile(
        file,
        original.replace(
          "  return Math.round((offset / length) * 100);",
          "  if (length <= 0) return 0;\n  const percent = Math.round((offset / length) * 100);\n  return Math.max(0, Math.min(100, percent));",
        ),
      );
      await writeFile(
        join(home, "config.toml"),
        `model_provider = "offline"
model = "example-model"
[model_providers.offline]
name = "Example"
base_url = "http://127.0.0.1:${model.address().port}/v1"
wire_api = "responses"
`,
        { mode: 0o600 },
      );
    },
    {
      viewport: { width: 1440, height: 900 },
      reducedMotion: "reduce",
      colorScheme: "light",
    },
  );
} finally {
  model.close();
}
