// Real browser and native submissions. Only the model replies are loopback fixtures.
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { once } from "node:events";
import { writeFile } from "node:fs/promises";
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
  const id = "submission_" + n;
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
        content: [{ type: "output_text", text: "reply-" + n }],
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
    async ({ page, l }) => {
      const input = page.getByLabel("消息", { exact: true });
      const actions = [];
      const errors = [];
      page.on("pageerror", (e) => errors.push(e.message));
      page.on("request", (request) => {
        if (request.url().endsWith("/action"))
          actions.push(request.postDataJSON());
      });
      await page.evaluate(() => {
        const send = window.fetch;
        const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
        let count = 0;
        window.fetch = async (url, init) => {
          if (url !== "/api/v1/action") return send(url, init);
          // The first submission has high network latency. For later ones let
          // the real CLI events through before handing the receipt to React.
          if (++count === 1) {
            await wait(3000);
            return send(url, init);
          }
          const response = await send(url, init);
          await wait(550);
          return response;
        };
      });
      const same = "same message twice";
      await input.fill(same);
      await input.evaluate((el) => {
        el.addEventListener(
          "keydown",
          () => {
            const start = performance.now();
            requestAnimationFrame(() => {
              const bubble = document.querySelector(".scroll .outgoing .user");
              window.firstPaint = {
                ms: Math.round(performance.now() - start),
                visible: !!bubble?.getClientRects().length,
                text: bubble?.textContent,
                draft: el.value,
                status: document.querySelector(
                  ".scroll .execution [role=status]",
                )?.textContent,
                top: bubble?.getBoundingClientRect().top,
              };
            });
          },
          { once: true },
        );
      });
      const firstReceipt = page.waitForResponse("**/api/v1/action");
      await input.press("Enter");
      await page.waitForFunction(() => window.firstPaint);
      const paint = await page.evaluate(() => window.firstPaint);
      assert(paint.visible);
      assert(paint.text.includes(same));
      assert.equal(paint.draft, "");
      assert.equal(paint.status, "正在发送");
      assert.equal(requests.length, 0);
      console.log("First frame with 3s latency:", paint.ms, "ms");
      await input.fill(same);
      await input.press("Enter");
      assert((await firstReceipt).ok());
      await l(".live-row .user").waitFor();
      assert.equal(await input.inputValue(), same);
      await l(".execution").getByText("正在处理").waitFor();
      assert.equal(await l(".execution").count(), 1);
      assert(
        Math.abs((await l(".live-row .user").boundingBox()).y - paint.top) <= 1,
      );
      assert.equal(actions.length, 1);
      assert.equal(await l(".scroll .user").count(), 1);

      await l("input[type=file]").setInputFiles({
        name: "context.txt",
        mimeType: "text/plain",
        buffer: Buffer.from("context"),
      });
      await page.getByTitle("追加指导", { exact: true }).click();
      await l(".outgoing").filter({ hasText: "context.txt" }).waitFor();
      assert.equal(await input.inputValue(), "");
      await input.fill("queued item");
      const queueButton = page.getByRole("button", {
        name: "加入队列",
        exact: true,
      });
      const queueReceipt = page.waitForResponse(
        (r) =>
          r.url().endsWith("/action") &&
          r.request().postDataJSON()?.op === "enqueue",
      );
      await queueButton.click();
      await l(".message-queue").getByText("queued item").waitFor();
      assert.equal(await input.inputValue(), "");
      assert((await queueReceipt).ok());
      await l(".message-queue button").waitFor();
      assert.equal(await l(".message-queue > div").count(), 1);
      await input.fill("keep this draft");
      hold.resolve();
      await l(".scroll").getByText("reply-3", { exact: true }).waitFor();
      await l(".execution").waitFor({ state: "hidden" });
      await l(".outgoing, .message-queue").waitFor({ state: "detached" });
      assert.equal(
        await l(".scroll .user").filter({ hasText: same }).count(),
        2,
      );
      assert.equal(
        await l(".scroll .user").filter({ hasText: "queued item" }).count(),
        1,
      );
      assert.equal(await input.inputValue(), "keep this draft");

      await input.fill("events before receipt");
      await l(".editor footer button[title=发送]:enabled").waitFor();
      const late = page.waitForResponse("**/api/v1/action");
      await input.press("Enter");
      await l(".scroll .user")
        .filter({ hasText: "events before receipt" })
        .waitFor();
      await l(".scroll").getByText("reply-4", { exact: true }).waitFor();
      assert.equal(await l(".scroll .user").count(), 4);
      assert((await late).ok());
      assert.deepEqual(
        actions.map((a) => a.op),
        ["send", "steer", "enqueue", "send"],
      );
      assert.deepEqual(errors, []);
      console.log(
        "Optimistic send, identical steer, queue, draft migration and CLI reconciliation OK",
      );
    },
    async ({ home }) => {
      await writeFile(
        join(home, "config.toml"),
        `
model_provider = "fixture"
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
