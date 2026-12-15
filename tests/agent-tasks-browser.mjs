// Isolated Chromium and Codex app-server; only model responses are provided on loopback.
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { once } from "node:events";
import { dirname, join } from "node:path";
import { mkdir, writeFile } from "node:fs/promises";
import { localBrowser } from "./local-browser.mjs";

const requests = [];
const secondProjection = Promise.withResolvers();
const interruptProjection = Promise.withResolvers();
const secondStarted = Promise.withResolvers();
const interruptStarted = Promise.withResolvers();
const model = createServer(async (req, res) => {
  if (req.method !== "POST" || req.url !== "/v1/responses")
    return res.writeHead(404).end();
  const n = requests.push(
    JSON.parse(Buffer.concat(await Array.fromAsync(req)).toString()),
  );
  if (n === 2) {
    secondStarted.resolve();
    await secondProjection.promise;
  }
  if (n === 4) {
    interruptStarted.resolve();
    await interruptProjection.promise;
    if (res.destroyed) return;
  }
  const id = "agent_tasks_" + n;
  const item =
    n === 2
      ? {
          type: "function_call",
          name: "request_user_input",
          id: "task_format",
          call_id: "task_format_answer",
          arguments: JSON.stringify({
            questions: [
              {
                id: "format",
                header: "格式",
                question: "Choose a format for the agent fixture",
                options: [
                  { label: "表格", description: "按字段排列" },
                  { label: "列表", description: "按条目排列" },
                ],
              },
            ],
          }),
        }
      : {
          type: "message",
          role: "assistant",
          id: "msg_" + n,
          status: "completed",
          content: [{ type: "output_text", text: "agent-task-result-" + n }],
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
model.listen(0, "127.0.0.1");
await once(model, "listening");
try {
  await localBrowser(
    async ({ cwd, page, l, restart }) => {
      const other = join(dirname(cwd), "project-other");
      const box = page.getByLabel("消息", { exact: true });
      const panel = page.getByRole("dialog", { name: "任务中心", exact: true });
      const taskList = panel.locator(".agent-task-list");
      const taskDetails = panel.getByRole("region", { name: "任务详情" });
      const byTask = (s) =>
        taskList.getByRole("button", { name: new RegExp(s) });
      const button = (root, name) =>
        root.getByRole("button", { name, exact: true });
      const openAgents = () => button(page, "任务中心").click();
      const close = () => page.keyboard.press("Escape");
      async function send(text) {
        await box.fill(text);
        await box.press("Enter");
      }
      async function finished(n) {
        await l(".scroll")
          .getByText("agent-task-result-" + n, { exact: true })
          .waitFor();
        await l(".execution").waitFor({ state: "hidden" });
      }

      await send("agent task first project");
      await finished(1);
      await send("/agents");
      await panel.waitFor();
      await byTask("agent task first project").waitFor();
      assert.equal(requests.length, 1, "/agents must not reach the model");
      await close();

      await page.getByTitle("添加项目", { exact: true }).click();
      await button(page, "project-other").click();
      await button(page, "选择此文件夹").click();
      await l(".projectForm button.solid").click();
      await page.getByText("确认并添加").click();
      await l(".projectForm").waitFor({ state: "detached" });

      await send("/plan agent task second project");
      await secondStarted.promise;
      const loaded = page.waitForResponse(
        (r) => r.ok() && r.url().endsWith("/agent-tasks"),
      );
      await openAgents();
      const agentResponse = await loaded;
      const working = panel.getByRole("button", { name: /^执行中 1$/ });
      await working.click();
      await byTask("agent task second project").waitFor();
      assert.equal(await byTask("agent task first project").count(), 0);
      assert.equal(
        (await agentResponse.json()).items.some(
          (t) => t.cwd === other && t.taskStatus === "working",
        ),
        true,
      );

      secondProjection.resolve();
      await panel.getByRole("button", { name: /^需要处理 1$/ }).click();
      await byTask("agent task second project").waitFor();
      await button(taskDetails, "打开对话").click();
      await page
        .getByText("Choose a format for the agent fixture")
        .waitFor();
      await page.getByRole("button", { name: /表格 · 按字段排列/ }).click();
      await button(page, "提交").click();
      await finished(3);

      await openAgents();
      await byTask("agent task first project").waitFor();
      await byTask("agent task second project").waitFor();
      assert.equal(await taskList.getByRole("heading").count(), 2);
      await panel.getByLabel("分组", { exact: true }).selectOption("directory");
      assert.equal(await taskList.getByRole("heading").count(), 2);
      await panel.getByLabel("分组", { exact: true }).selectOption("model");
      await taskList
        .getByRole("heading", { name: "m0-offline", exact: true })
        .waitFor();
      await panel.getByLabel("搜索任务", { exact: true }).fill("first project");
      await byTask("agent task second project").waitFor({ state: "hidden" });
      await byTask("agent task first project").waitFor();
      await byTask("agent task first project").press("Enter");
      await l(".scroll")
        .getByText("agent-task-result-1", { exact: true })
        .waitFor();

      // Stopping is limited to the exact native turn this WebUI started.
      await openAgents();
      await byTask("agent task first project").click();
      await button(panel, "新对话").click();
      await send("agent task to interrupt");
      await interruptStarted.promise;
      await openAgents();
      await byTask("agent task to interrupt").click();
      const stopping = page.waitForResponse(
        (r) =>
          r.url().endsWith("/api/v1/action") &&
          r.request().postDataJSON()?.op === "interrupt",
      );
      await button(taskDetails, "停止").click();
      const stopped = await stopping;
      assert.equal(stopped.status(), 200);
      const stop = stopped.request().postDataJSON();
      assert(stop.turnId);
      await button(taskDetails, "停止").waitFor({ state: "hidden" });
      interruptProjection.resolve();

      await byTask("agent task first project").click();
      const archiving = page.waitForResponse(
        (r) =>
          r.url().endsWith("/api/v1/action") &&
          r.request().postDataJSON()?.op === "archive",
      );
      await button(taskDetails, "归档").click();
      assert.equal((await archiving).status(), 200);
      await byTask("agent task first project").waitFor({ state: "hidden" });
      await close();

      // A formerly authorized project must not leak into this endpoint.
      const headers = await agentResponse.request().allHeaders();
      const post = (route, data) =>
        page.request.post(new URL(route, agentResponse.url()).href, {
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
          data,
        });
      assert.equal(
        (await post("/api/v1/project", { cwd: other, op: "remove" })).status(),
        200,
      );
      const after = await post("/api/v1/agent-tasks", {});
      assert.equal(after.status(), 200);
      assert((await after.json()).items.every((task) => task.cwd === cwd));

      await restart();
      await openAgents();
      await panel.getByRole("button", { name: /^非活动 [1-9]/ }).click();
      await byTask("agent task to interrupt").waitFor();
      assert.equal(await byTask("agent task second project").count(), 0);
      assert.equal(await byTask("agent task first project").count(), 0);
      assert.equal(requests.length, 4);
      console.log(
        "CLI /agents: cross-project task list, native working and input request, grouping/search, open/new, exact-turn stop, archive and project isolation OK",
      );
    },
    async ({ root, home }) => {
      await mkdir(join(root, "project-other"));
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
      );
    },
  );
} finally {
  secondProjection.resolve();
  interruptProjection.resolve();
  model.closeAllConnections();
  model.close();
}
