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
  "An empty document causes a division by zero. Check the document length before calculating the percentage.",
  "",
  "Suggested changes",
  "",
  "- Return 0% for an empty document.",
  "- Clamp the result to 0–100% to handle overscroll.",
  "- Test empty documents, negative offsets, and offsets beyond the end.",
  "",
  "See [progress.ts](progress.ts#L2) for the implementation.",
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
        .getByLabel("Message", { exact: true })
        .fill(
          "Review the reading progress calculation. Which edge cases should we test?",
        );
      await click("Send");
      await l(".scroll article")
        .getByText("Suggested changes", { exact: true })
        .waitFor();
      await l(".execution").waitFor({ state: "hidden" });
      await l(".editor .model-control").filter({ hasText: "example-model" }).waitFor();
      await l("aside nav").getByText(/Review the reading/).first().waitFor();
      await capture("workspace");
      const editor = page.getByLabel("Message", { exact: true });
      const desktop = page.viewportSize();
      await editor.fill("/");
      await l(".slash-group").first().waitFor();
      await capture("commands");
      await editor.press("Escape");
      for (const [name, ready, mobile] of [
        ["agents", ".task-info", false],
        ["import", ".import-providers", false],
        ["theme", ".theme-cards", false],
        ["presets", ".preset-toolbar", false],
        ["title", ".surface-preview", true],
        ["import", ".import-providers", true],
        ["theme", ".theme-cards", true],
      ]) {
        await page.setViewportSize(mobile ? { width: 412, height: 860 } : desktop);
        const dark = mobile || name === "theme";
        await page.emulateMedia({ colorScheme: dark ? "dark" : "light" });
        await editor.fill("/" + name);
        await editor.press("Enter");
        const panel = l("dialog[open]").last();
        await panel.locator(ready).first().waitFor();
        if (name === "presets") {
          await panel.locator(".preset-toolbar .solid").click();
          await panel.getByLabel("Prompt or slash command").fill(
            "Review the current diff for edge cases and suggest focused tests.",
          );
        }
        await page.mouse.move(0, 0);
        await page.evaluate(() => document.fonts.ready);
        await panel.screenshot({
          path: join(out, name + (mobile ? "-mobile" : "") + ".png"),
          animations: "disabled",
        });
        await page.keyboard.press("Escape");
        await panel.waitFor({ state: "hidden" });
      }
      await page.setViewportSize(desktop);
      await page.emulateMedia({ colorScheme: "light" });
      await click("Changes");
      await page.getByRole("button", { name: "Git", exact: true }).click();
      const divider = page.getByRole("separator", { name: "Panel width" });
      for (let i = 0; i < 18; i++) await divider.press("ArrowLeft");
      await click("progress.ts");
      await l(".patch .plus").filter({ hasText: "Math.min" }).waitFor();
      await capture("review");
      console.log("Captured the README gallery from isolated Chromium.");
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
    "en",
  );
} finally {
  model.close();
}
