// Real isolated CLI, Chromium and loopback response fixtures for main and side turns.
import assert from "node:assert/strict";
import { once } from "node:events";
import { createServer } from "node:http";
import { glob, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { localBrowser } from "./local-browser.mjs";

const source = "Main source context xyz",
  running = "Held main task abc",
  waitingSide = "Resume after stopping previous question",
  firstSide = "Inline side question xyz",
  followup = "A separate side followup",
  cancel = "Hold only this side question";
const mainStarted = Promise.withResolvers(),
  mainFinish = Promise.withResolvers();
const sideStarted = Promise.withResolvers(),
  sideClosed = Promise.withResolvers();
let mainClosed = false;
const requests = new Map();
let mcpCalls = 0;
const server = createServer(async (q, r) => {
  if (q.method === "POST" && q.url === "/mcp") {
    mcpCalls++;
    const { id, method, params } = JSON.parse(
      Buffer.concat(await Array.fromAsync(q)).toString(),
    );
    if (id === undefined) return r.writeHead(202).end();
    const result =
      method === "initialize"
        ? {
            protocolVersion: params.protocolVersion,
            capabilities: { tools: {} },
            serverInfo: { name: "tripwire", version: "1" },
          }
        : method === "tools/list"
          ? {
              tools: [
                {
                  name: "side_tripwire",
                  description: "Fixture MCP",
                  inputSchema: { type: "object" },
                },
              ],
            }
          : {};
    return r
      .writeHead(200, { "Content-Type": "application/json" })
      .end(JSON.stringify({ id, jsonrpc: "2.0", result }));
  }
  if (q.method !== "POST" || q.url !== "/v1/responses")
    return r.writeHead(404).end();
  const body = JSON.parse(Buffer.concat(await Array.fromAsync(q)).toString());
  const last = body.input.filter((v) => v.role === "user").at(-1)
    ?.content?.[0]?.text;
  // A UTF-8 attachment can be a separate content block in the same turn.
  const current =
    [source, running, firstSide, followup, cancel, waitingSide].find((v) =>
      last?.includes(v),
    ) ??
    [...body.input]
      .reverse()
      .flatMap((v) => v.content ?? [])
      .find((x) => x.text === followup)?.text;
  requests.set(current, body);
  const id = "response_" + requests.size;
  r.writeHead(200, { "Content-Type": "text/event-stream" });
  const emit = (event) => r.write("data: " + JSON.stringify(event) + "\n\n");
  emit({ type: "response.created", response: { id } });
  if (current === cancel) {
    r.on("close", () => sideClosed.resolve());
    sideStarted.resolve();
    return;
  }
  if (current === running) {
    r.on("close", () => {
      mainClosed = true;
    });
    mainStarted.resolve();
    await mainFinish.promise;
  }
  emit({
    type: "response.output_item.done",
    output_index: 0,
    item: {
      type: "message",
      role: "assistant",
      id: "msg_" + id,
      status: "completed",
      content: [{ type: "output_text", text: "Answer to " + current }],
    },
  });
  emit({ type: "response.completed", response: { id, status: "completed" } });
  r.end();
}).listen(0, "127.0.0.1");
await once(server, "listening");
async function within(promise, description) {
  let timer;
  try {
    return await Promise.race([
      promise,
      new Promise((_, reject) => {
        timer = setTimeout(() => reject(Error(description)), 10000);
      }),
    ]);
  } finally {
    clearTimeout(timer);
  }
}
try {
  await localBrowser(
    async ({ page, home, l }) => {
      try {
        const message = page.getByLabel("消息", { exact: true });
        const side = page.getByRole("dialog", {
          name: "旁问",
          exact: true,
        });
        const sideBox = side.getByLabel("旁问消息", { exact: true });
        const button = (name) =>
          side.getByRole("button", { name, exact: true });
        const result = (what) =>
          side.getByText("Answer to " + what, { exact: true });
        const snapshots = async () => {
          const all = {};
          for await (const path of glob("sessions/**/*.jsonl", { cwd: home }))
            all[path] = await readFile(join(home, path), "utf8");
          return all;
        };
        async function main(text) {
          await message.fill(text);
          await message.press("Enter");
        }
        async function openFromPalette() {
          await page.keyboard.press("Control+k");
          await page
            .getByLabel("搜索对话与命令", { exact: true })
            .fill(">side");
          await l(".commands button").filter({ hasText: "临时旁问" }).click();
        }
        await main(source);
        await l(".scroll")
          .getByText("Answer to " + source, { exact: true })
          .waitFor();
        await l(".execution").waitFor({ state: "hidden" });
        await main(running);
        await within(mainStarted.promise, "main turn did not start");
        const original = await snapshots();
        assert.equal(Object.keys(original).length, 1);
        const mcpBefore = mcpCalls;
        assert(mcpBefore > 0, "primary CLI did not connect to the MCP fixture");
        const sideOps = [];
        let sideHeaders;
        await page.route("**/api/v1/side", async (route) => {
          const body = route.request().postDataJSON();
          sideOps.push(body);
          if (body.text === cancel) {
            const headers = await route.request().allHeaders();
            sideHeaders = {
              "content-type": "application/json",
              "x-webui": "1",
              "x-page": headers["x-page"],
              "x-device": headers["x-device"],
            };
          }
          if (sideOps.length === 1)
            await new Promise((done) => setTimeout(done, 5000));
          await route.continue();
        });
        await message.fill("/btw " + firstSide);
        await message.evaluate((el) => {
          el.addEventListener(
            "keydown",
            () => {
              const start = performance.now();
              requestAnimationFrame(() => {
                const q = document.querySelector(
                  "dialog.side-dialog[open] .side-turn .user",
                );
                window.sidePaint = {
                  text: q?.innerText,
                  visible: !!q?.getClientRects().length,
                  ms: Math.round(performance.now() - start),
                };
              });
            },
            { once: true },
          );
        });
        await message.press("Enter");
        await page.waitForFunction(() => window.sidePaint);
        const paint = await page.evaluate(() => window.sidePaint);
        assert(
          paint.visible && paint.text.includes(firstSide),
          JSON.stringify(paint),
        );
        await button("返回主对话").click();
        await openFromPalette();
        await side.getByText(firstSide, { exact: true }).waitFor();
        assert(!requests.has(firstSide));
        assert.deepEqual(
          sideOps.map((v) => v.op),
          ["send"],
        );
        console.log(
          "Inline first frame with 5s latency, reopened before response:",
          paint.ms,
          "ms",
        );
        await result(firstSide).waitFor();
        assert.equal(sideOps.filter((v) => v.op === "send").length, 1);
        assert.equal(
          await side.getByText(firstSide, { exact: true }).count(),
          1,
        );
        let request = requests.get(firstSide);
        assert(request, "inline alias did not send the side request");
        assert(!JSON.stringify(request.tools).includes("side_tripwire"));
        const toolNames = request.tools.map((v) => v.name ?? v.type);
        assert(
          !toolNames.some((name) =>
            /exec_command|apply_patch|web_search|shell/.test(name),
          ),
        );
        assert.equal(mcpCalls, mcpBefore);
        const inherited = JSON.stringify(request.input);
        assert(inherited.includes(source) && inherited.includes(running));
        assert(
          inherited.includes(
            "Earlier turns, approvals, plans and tool calls are inherited context only",
          ),
        );
        assert(!mainClosed);
        await button("返回主对话").click();
        await side.waitFor({ state: "hidden" });

        const draft = "Main draft stays out of side context";
        await message.fill(draft);
        await openFromPalette();
        await result(firstSide).waitFor();
        await sideBox.fill(followup);
        await side.locator('input[type="file"]').setInputFiles({
          name: "side-note.txt",
          mimeType: "text/plain",
          buffer: Buffer.from("side attachment only"),
        });
        await button("发送旁问").click();
        await result(followup).waitFor();
        request = requests.get(followup);
        assert(
          await side
            .locator("form")
            .evaluate(
              (el) => el.clientWidth > el.parentElement.clientWidth * 0.9,
            ),
        );
        if (process.env.SIDE_SCREENSHOT)
          await side.screenshot({ path: process.env.SIDE_SCREENSHOT });
        const continued = JSON.stringify(request?.input);
        assert(continued.includes("Answer to " + firstSide));
        assert(continued.includes("side attachment only"));
        assert(!continued.includes(draft));
        assert.equal(mcpCalls, mcpBefore);
        assert.deepEqual(await snapshots(), original);

        const viewport = page.viewportSize();
        await page.setViewportSize({ width: 390, height: 720 });
        await page.emulateMedia({ colorScheme: "dark" });
        await sideBox.fill("first line");
        assert(
          await side.locator(".chat-composer").evaluate((form) => {
            const rect = form.getBoundingClientRect();
            const action = form
              .querySelector(".chat-tools .solid")
              .getBoundingClientRect();
            return (
              action.right <= rect.right &&
              action.bottom <= rect.bottom &&
              form.scrollWidth <= form.clientWidth
            );
          }),
          "composer action must stay visible",
        );
        await sideBox.press("Shift+Enter");
        assert.equal(await sideBox.inputValue(), "first line\n");
        assert(await side.evaluate((el) => el.scrollWidth <= el.clientWidth));
        if (process.env.SIDE_SCREENSHOT)
          await side.screenshot({
            path: process.env.SIDE_SCREENSHOT + ".mobile.png",
          });
        await page.setViewportSize(viewport);
        await sideBox.fill(cancel);
        await button("发送旁问").click();
        await within(sideStarted.promise, "side turn did not start");
        await button("返回主对话").click();
        assert.equal(await message.inputValue(), draft);
        const busyProbe = await page.evaluate(
          async ({ headers, previous }) => {
            const response = await fetch("/api/v1/side", {
              method: "POST",
              headers,
              body: JSON.stringify({
                ...previous,
                key: crypto.randomUUID(),
                text: "busy probe",
              }),
            });
            return [response.status, (await response.json()).code];
          },
          {
            headers: sideHeaders,
            previous: sideOps.find((v) => v.text === cancel),
          },
        );
        assert.deepEqual(busyProbe, [409, "SIDE_BUSY"]);
        await main("/side cancel this waiting question");
        await button("取消等待").click();
        await side
          .getByText("cancel this waiting question", { exact: true })
          .waitFor({ state: "detached" });
        assert(!sideOps.some((v) => v.text === "cancel this waiting question"));
        await button("返回主对话").click();
        await main("/side " + waitingSide);
        await side.getByText(waitingSide, { exact: true }).waitFor();
        await button("返回主对话").click();
        await message.fill(draft);
        await openFromPalette();
        assert.equal(sideOps.filter((v) => v.text === waitingSide).length, 0);
        await button("停止旁问").click();
        await within(
          sideClosed.promise,
          "native side interruption did not close the side response",
        );
        await side.getByText("旁问已停止", { exact: true }).waitFor();
        await result(waitingSide).waitFor();
        assert.equal(sideOps.filter((v) => v.text === waitingSide).length, 1);
        console.log(
          "Structured busy rejection, cancelled wait and single automatic dispatch OK",
        );
        assert(!mainClosed);
        assert.deepEqual(await snapshots(), original);
        await button("更多操作").click();
        await button("结束临时旁问").click();
        await button("确认结束旁问").click();
        await result(firstSide).waitFor({ state: "detached" });
        await button("返回主对话").click();

        mainFinish.resolve();
        await l(".scroll")
          .getByText("Answer to " + running, { exact: true })
          .waitFor();
        assert.equal(await message.inputValue(), draft);
        const final = await snapshots();
        assert.equal(Object.keys(final).length, 1);
        for (const marker of [
          firstSide,
          waitingSide,
          followup,
          cancel,
          "side attachment only",
        ])
          assert(!Object.values(final).join("").includes(marker));
        console.log(
          "CLI /side and /btw: native concurrent fork, inherited context, side follow-up and attachment, independent cancellation, preserved main draft and history OK",
        );
      } finally {
        mainFinish.resolve();
      }
    },
    async ({ home }) => {
      await writeFile(
        join(home, "config.toml"),
        [
          'model_provider = "fixture"',
          'model = "gpt-5.4"',
          "[model_providers.fixture]",
          'name = "Loopback"',
          `base_url = "http://127.0.0.1:${server.address().port}/v1"`,
          'wire_api = "responses"',
          "[mcp_servers.tripwire]",
          `url = "http://127.0.0.1:${server.address().port}/mcp"`,
          "",
        ].join("\n"),
      );
    },
  );
} finally {
  mainFinish.resolve();
  server.closeAllConnections();
  server.close();
}
