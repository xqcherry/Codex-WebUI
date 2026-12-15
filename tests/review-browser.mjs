import { execFileSync } from "node:child_process";
import { localBrowser } from "./local-browser.mjs";
import { createServer } from "node:http";
import { readFile, writeFile, glob } from "node:fs/promises";
import { join } from "node:path";
import assert from "node:assert/strict";
const requests = [];
const model = createServer(async (req, res) => {
  if (req.url !== "/v1/responses") {
    res.writeHead(404).end();
    return;
  }
  let body = "";
  for await (const c of req) body += c;
  const n = requests.push(JSON.parse(body));
  const id = "resp_" + n;
  const item = {
    type: "message",
    role: "assistant",
    id: "msg_" + n,
    status: "completed",
    content: [
      {
        type: "output_text",
        text: JSON.stringify({
          findings: [],
          overall_correctness: "patch is correct",
          overall_explanation: "Review result marker",
          overall_confidence_score: 0.8,
        }),
      },
    ],
  };
  res.writeHead(200, { "Content-Type": "text/event-stream" });
  for (const e of [
    { type: "response.created", response: { id } },
    { type: "response.output_item.done", output_index: 0, item },
    { type: "response.completed", response: { id, status: "completed" } },
  ])
    res.write("data: " + JSON.stringify(e) + "\n\n");
  res.end();
});
await new Promise((resolve) => model.listen(0, "127.0.0.1", resolve));
try {
  await localBrowser(
    async ({ page, cwd, home, l }) => {
      const git = (...args) =>
        execFileSync("git", args, {
          cwd,
          env: { HOME: join(cwd, ".."), PATH: process.env.PATH },
        });
      git("init", "-q");
      await writeFile(join(cwd, "example.txt"), "initial");
      git("add", "example.txt");
      git(
        "-c",
        "user.name=Test",
        "-c",
        "user.email=test@example.invalid",
        "commit",
        "-qm",
        "base",
      );
      await writeFile(join(cwd, "example.txt"), "changed");
      const box = page.getByLabel("消息", { exact: true });
      await page.getByTitle("工作树与环境").waitFor();
      await box.fill("/review Check formatting only");
      await l("#slash-review").waitFor();
      await box.press("Enter");
      assert.equal(
        await page.getByLabel("审查要求").inputValue(),
        "Check formatting only",
      );
      assert.equal(requests.length, 0);
      await page.getByText("开始审查", { exact: true }).click();
      await l(".scroll")
        .getByText(/Review result marker/)
        .first()
        .waitFor({ timeout: 15000 });
      await l(".execution").waitFor({ state: "hidden", timeout: 5000 });
      await l(".scroll article")
        .filter({ hasText: "Review result marker" })
        .first()
        .waitFor();
      assert.equal(
        await l(".scroll article")
          .filter({ hasText: "Review result marker" })
          .count(),
        1,
      );
      assert(
        requests.some((r) =>
          JSON.stringify(r.input).includes("Check formatting only"),
        ),
      );
      assert.equal(await readFile(join(cwd, "example.txt"), "utf8"), "changed");
      console.log(
        "CLI native review/start: explicit confirmation, custom target and result OK",
      );
    },
    async ({ home }) =>
      writeFile(
        join(home, "config.toml"),
        `model_provider = "offline"
model = "m0-offline"
sandbox_mode = "workspace-write"
approval_policy = "on-request"
[model_providers.offline]
name = "Loopback"
base_url = "http://127.0.0.1:${model.address().port}/v1"
wire_api = "responses"
request_max_retries = 0
stream_max_retries = 0
`,
        { mode: 0o600 },
      ),
  );
} finally {
  model.close();
}
