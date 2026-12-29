// The fixture model invokes the real CLI spawn tool; no fake child IDs or transcripts.
import assert from "node:assert/strict";
import { once } from "node:events";
import { createServer } from "node:http";
import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import { localBrowser } from "./local-browser.mjs";

let seq = 0,
  spawned = false,
  nested = false;
const seen = [];
const stopHold = Promise.withResolvers();
const server = createServer(async (req, res) => {
  if (req.method !== "POST" || req.url !== "/v1/responses") {
    res.writeHead(404).end();
    return;
  }
  const payload = JSON.parse(
    Buffer.concat(await Array.fromAsync(req)).toString(),
  );
  const user = payload.input.filter((item) => item.role === "user").at(-1)
    ?.content?.[0]?.text;
  seen.push({ user, input: payload.input });
  const n = ++seq;
  const id = "sub_" + n;
  let item;
  const spawnRoot = user === "create first subagent" && !spawned;
  const spawnNested = user === "fixture child assignment" && !nested;
  if (spawnRoot || spawnNested) {
    if (spawnRoot) spawned = true;
    else nested = true;
    const ns = payload.tools.find((t) =>
      t.tools?.some((f) => f.name === "spawn_agent"),
    );
    assert(ns);
    item = {
      type: "function_call",
      name: "spawn_agent",
      namespace: ns.name,
      id: "fc_" + n,
      call_id: "spawn_fixture_" + n,
      status: "completed",
      arguments: JSON.stringify({
        message: spawnRoot
          ? "fixture child assignment"
          : "fixture nested assignment",
      }),
    };
  } else {
    if (user === "stoppable child turn") await stopHold.promise;
    const text =
      user === "fixture nested assignment"
        ? "native nested result"
        : user === "fixture child assignment"
          ? "native child result"
          : user === "direct follow-up in child"
            ? "native child reply to follow-up"
            : user === "independent parent"
              ? "independent parent result"
              : "native parent result";
    item = {
      type: "message",
      role: "assistant",
      id: "msg_" + n,
      status: "completed",
      content: [{ type: "output_text", text }],
    };
  }
  res.writeHead(200, { "Content-Type": "text/event-stream" });
  for (const event of [
    { type: "response.created", response: { id } },
    { type: "response.output_item.done", output_index: 0, item },
    { type: "response.completed", response: { id, status: "completed" } },
  ])
    res.write("data: " + JSON.stringify(event) + "\n\n");
  res.end();
});
server.listen(0, "127.0.0.1");
await once(server, "listening");
try {
  await localBrowser(
    async ({ page, l, restart, cwd }) => {
      const box = page.getByLabel("消息", { exact: true });
      const panel = page.getByRole("dialog", { name: "子代理", exact: true });
      const transcript = panel.getByRole("region", {
        name: "子代理对话",
        exact: true,
      });
      const followup = panel.getByRole("textbox", {
        name: "子代理追问",
        exact: true,
      });
      async function chat(text, expected) {
        await box.fill(text);
        await box.press("Enter");
        await l(".scroll")
          .getByText(expected, { exact: true })
          .waitFor({ timeout: 15000 });
        await l(".execution").waitFor({ state: "hidden" });
      }
      async function open() {
        await box.fill("/subagents");
        await l("#slash-subagents").waitFor();
        await box.press("Enter");
        await panel.waitFor();
      }
      const findChild = () =>
        panel
          .locator(".subagent-list button")
          .filter({ hasText: "fixture child assignment" });
      await chat("create first subagent", "native parent result");
      await open();
      const dataReply = page.waitForResponse(
        (r) =>
          r.ok() &&
          r.url().endsWith("/api/v1/subagents") &&
          r.request().postDataJSON().threadId,
      );
      await findChild().click();
      const first = await dataReply;
      const firstScope = first.request().postDataJSON();
      assert.notEqual(firstScope.rootId, firstScope.threadId);
      await transcript
        .getByText("native child result", { exact: true })
        .waitFor();
      await followup.fill("keep this draft");
      if (process.env.AGENT_SCREENSHOT)
        await panel.screenshot({ path: process.env.AGENT_SCREENSHOT });
      await panel
        .locator(".subagent-list button")
        .filter({ hasText: "fixture nested assignment" })
        .click();
      await transcript
        .getByText("native nested result", { exact: true })
        .waitFor();
      await panel
        .getByRole("navigation", { name: "子代理路径" })
        .getByRole("button")
        .nth(1)
        .click();
      await transcript
        .getByText("native child result", { exact: true })
        .waitFor();
      assert.equal(await followup.inputValue(), "keep this draft");
      await followup.fill("direct follow-up in child");
      await panel
        .getByRole("button", { name: "发送只读追问", exact: true })
        .click();
      await transcript
        .getByText("native child reply to follow-up", { exact: true })
        .waitFor();
      const childTurn = seen.find(
        (x) => x.user === "direct follow-up in child",
      );
      assert.match(JSON.stringify(childTurn.input), /read-only/);
      assert.equal(
        await l(".scroll")
          .getByText("direct follow-up in child", { exact: true })
          .count(),
        0,
      );

      await followup.fill("stoppable child turn");
      await panel
        .getByRole("button", { name: "发送只读追问", exact: true })
        .click();
      await panel
        .getByRole("button", { name: "停止子轮次", exact: true })
        .click();
      stopHold.resolve();
      await transcript.getByText("已中断", { exact: true }).waitFor();
      await page.keyboard.press("Escape");

      await page.keyboard.press("Control+Shift+o");
      await chat("independent parent", "independent parent result");
      const otherReply = page.waitForResponse(
        (r) =>
          r.ok() &&
          r.url().endsWith("/api/v1/subagents") &&
          !r.request().postDataJSON().threadId,
      );
      await open();
      const other = await otherReply;
      const body = other.request().postDataJSON();
      assert.notEqual(body.rootId, firstScope.rootId);
      await panel
        .getByText("当前对话没有已发现的子代理", { exact: true })
        .waitFor();
      const headers = await other.request().allHeaders();
      const denied = await page.request.post(other.url(), {
        headers: Object.fromEntries(
          [
            "origin",
            "sec-fetch-site",
            "x-webui",
            "content-type",
            "x-page",
            "x-device",
          ].map((key) => [key, headers[key]]),
        ),
        data: { rootId: body.rootId, threadId: firstScope.threadId },
      });
      assert.equal(denied.status(), 404);
      assert.equal((await denied.json()).issue.code, "thread.agentMissing");
      const beforeDeniedSend = seen.length;
      const wrongParent = await page.request.post(
        new URL("/api/v1/action", other.url()).href,
        {
          headers: Object.fromEntries(
            [
              "origin",
              "sec-fetch-site",
              "x-webui",
              "content-type",
              "x-page",
              "x-device",
            ].map((key) => [key, headers[key]]),
          ),
          data: {
            key: crypto.randomUUID(),
            op: "send",
            subagentRoot: body.rootId,
            cwd,
            threadId: firstScope.threadId,
            text: "blocked cross-root follow-up",
          },
        },
      );
      assert.equal(wrongParent.status(), 404);
      assert.equal(
        (await wrongParent.json()).issue.code,
        "thread.agentMissing",
      );
      assert.equal(seen.length, beforeDeniedSend);

      await restart();
      await page.getByText("project", { exact: true }).first().click();
      await l(".thread")
        .getByText("create first subagent", { exact: true })
        .click();
      await open();
      await findChild().click();
      await transcript
        .getByText("native child reply to follow-up", { exact: true })
        .waitFor();
      await page.setViewportSize({ width: 390, height: 720 });
      await page.emulateMedia({ colorScheme: "dark" });
      await followup.fill("mobile draft");
      assert(
        await panel.locator(".chat-composer").evaluate((form) => {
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
      assert(await panel.evaluate((el) => el.scrollWidth <= el.clientWidth));
      if (process.env.AGENT_SCREENSHOT)
        await panel.screenshot({
          path: process.env.AGENT_SCREENSHOT + ".mobile.png",
        });
      await panel.getByRole("button", { name: "返回列表" }).click();
      await findChild().click();
      assert.equal(await followup.inputValue(), "mobile draft");
      console.log(
        "Native subagents: parent-scoped discovery, nested navigation, child history, read-only follow-up, interrupt, cross-root rejection and reopen after restart OK",
      );
    },
    async ({ home }) => {
      await writeFile(
        join(home, "config.toml"),
        `
model_provider = "fixture"
model = "m0-offline"
sandbox_mode = "workspace-write"
approval_policy = "on-request"
[agents]
max_depth = 2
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
  );
} finally {
  stopHold.resolve();
  server.close();
}
