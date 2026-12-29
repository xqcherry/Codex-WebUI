// Real browser and native Plan turns. Only the model replies are loopback fixtures.
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { once } from "node:events";
import { glob, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { localBrowser } from "./local-browser.mjs";

const hold = Promise.withResolvers();
const requests = [];
const model = createServer(async (req, res) => {
  if (req.method !== "POST" || req.url !== "/v1/responses") {
    res.writeHead(404).end();
    return;
  }
  const n = requests.push(
    JSON.parse(Buffer.concat(await Array.fromAsync(req)).toString()),
  );
  if (n === 1) await hold.promise;
  const id = "plan_" + n;
  res.writeHead(200, { "Content-Type": "text/event-stream" });
  for (const e of [
    { type: "response.created", response: { id } },
    {
      type: "response.output_item.done",
      output_index: 0,
      item: {
        type: "message",
        role: "assistant",
        id: "msg_" + n,
        status: "completed",
        content: [{ type: "output_text", text: "plan-command-result-" + n }],
      },
    },
    { type: "response.completed", response: { id, status: "completed" } },
  ])
    res.write("data: " + JSON.stringify(e) + "\n\n");
  res.end();
});
model.listen(0, "127.0.0.1");
await once(model, "listening");

try {
  await localBrowser(
    async ({ page, home, l }) => {
      const input = page.getByLabel("消息", { exact: true });
      const capsule = page.getByRole("button", { name: "Plan 模式", pressed: true });
      const cmd = "Plan a first step\nThen preserve this second line.";
      await l("input[type=file]").setInputFiles([
        {
          name: "plan-context.txt",
          mimeType: "text/plain",
          buffer: Buffer.from("inline-plan-context"),
        },
      ]);
      await l(".chips").getByText("plan-context.txt").waitFor();
      const toggle = page.getByRole("button", { name: "Plan 模式" });
      await input.fill("pending draft");
      await input.evaluate(el => el.setSelectionRange(2, 5));
      await toggle.click();
      await capsule.waitFor();
      assert.deepEqual(await input.evaluate(el => [
        document.activeElement === el, el.selectionStart, el.selectionEnd,
      ]), [true, 2, 5]);
      assert.equal(await page.getByRole("dialog").count(), 0);
      assert.equal(await input.inputValue(), "pending draft");
      await toggle.click();
      assert.equal(await toggle.getAttribute("aria-pressed"), "false");
      assert.equal(requests.length, 0);
      await input.fill("/plan " + cmd);
      await l("#slash-plan").waitFor();

      // A failing action must keep the literal command and the attachments.
      const url = "**/api/v1/action";
      const reject = (route) =>
        route.fulfill({
          status: 409,
          contentType: "application/json",
          body: JSON.stringify({
            issue: { code: "thread.occupied" },
            error: "fixture submission rejected",
          }),
        });
      await page.route(url, reject);
      await input.press("Enter");
      await page.locator('[data-issue="thread.occupied"]').waitFor();
      assert.equal(
        await page.getByText("fixture submission rejected").count(),
        0,
      );
      assert.equal(await input.inputValue(), "/plan " + cmd);
      assert.equal(await l(".chips").getByText("plan-context.txt").count(), 1);
      assert.equal(requests.length, 0);
      await page.unroute(url, reject);

      const submitted = page.waitForResponse(
        (r) => r.url().endsWith("/api/v1/action") && r.ok(),
      );
      await input.press("Enter");
      const action = (await submitted).request().postDataJSON();
      assert.equal(action.op, "send");
      assert.equal(action.mode, "plan");
      assert.equal(action.text, cmd);
      assert.equal(action.files.length, 1);
      await capsule.waitFor();
      const label = l(".execution [role=status]");
      await label.filter({ hasText: "正在规划" }).waitFor();
      const animation = () =>
        label.evaluate((el) => getComputedStyle(el).animationName);
      await page.emulateMedia({ reducedMotion: "no-preference" });
      assert.equal(await animation(), "execution-sweep");
      await page.emulateMedia({ reducedMotion: "reduce" });
      assert.equal(await animation(), "none");
      await page.emulateMedia({ reducedMotion: "no-preference" });
      const time = l(".execution-time");
      await time.waitFor();
      assert(await toggle.isDisabled());
      assert.match(await time.innerText(), /^([5-9]|[1-9]\d+)s$/);
      assert.equal(await time.getAttribute("aria-hidden"), "true");
      assert.equal(await input.inputValue(), "");
      const stillDraft = "/plan This cannot be sent mid-turn.";
      await input.fill(stillDraft);
      await input.press("Enter");
      await l(".slash-hint").waitFor();
      hold.resolve();
      await l(".scroll")
        .getByText("plan-command-result-1", { exact: true })
        .waitFor();
      await l(".execution").waitFor({ state: "hidden" });
      assert.equal(await input.inputValue(), stillDraft);
      assert.equal(requests.length, 1);
      assert(JSON.stringify(requests[0].input).includes("inline-plan-context"));

      await input.fill("/plan Retain Plan mode when resubmitting");
      await l("#slash-plan").waitFor();
      await input.press("Enter");
      await l(".scroll")
        .getByText("plan-command-result-2", { exact: true })
        .waitFor();
      await l(".execution").waitFor({ state: "hidden" });
      await capsule.waitFor();
      await input.fill("/plan");
      await input.press("Enter");
      await page.getByRole("button", { name: "Plan 模式", pressed: false }).waitFor();
      assert.equal(requests.length, 2);
      await input.fill("/src/example.ts\nOrdinary multiline message");
      await input.press("Enter");
      await l(".scroll")
        .getByText("plan-command-result-3", { exact: true })
        .waitFor();
      await l(".execution").waitFor({ state: "hidden" });

      const modes = [];
      for await (const file of glob("sessions/**/*.jsonl", { cwd: home })) {
        for (const line of (await readFile(join(home, file), "utf8"))
          .trim()
          .split("\n")) {
          const record = JSON.parse(line);
          if (record.type === "turn_context")
            modes.push(record.payload.collaboration_mode.mode);
        }
      }
      assert.deepEqual(modes, ["plan", "plan", "default"]);
      assert.equal(requests.length, 3);
      console.log(
        "CLI /plan: multiline arguments, attachment, rejected draft, running-turn guard and native mode readback OK",
      );
    },
    async ({ home }) => {
      await writeFile(
        join(home, "config.toml"),
        `
model_provider = "fixture"
model = "m0-offline"
sandbox_mode = "read-only"
approval_policy = "on-request"
[model_providers.fixture]
name = "Fixture"
base_url = "http://127.0.0.1:${model.address().port}/v1"
wire_api = "responses"
request_max_retries = 0
stream_max_retries = 0
`,
        { mode: 0o600 },
      );
    },
  );
} finally {
  hold.resolve();
  model.close();
}
