// Isolated Chromium and Codex app-server; only model responses are provided on loopback.
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { execFileSync } from "node:child_process";
import { once } from "node:events";
import { dirname, join } from "node:path";
import { mkdir, writeFile } from "node:fs/promises";
import { localBrowser } from "./local-browser.mjs";
import { pickChoice } from "./choice-menu.mjs";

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
      const extra = async (name) => {
        await button(taskDetails, "更多操作").click();
        await button(taskDetails, name).click();
      };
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

      if (process.env.TASK_SMOKE) {
        await box.fill("/");
        for (const key of ["side", "btw", "subagents", "ps", "stop"]) {
          const command = l("#slash-" + key);
          await command.waitFor();
          assert(await command.isDisabled());
        }
      }
      await send("agent task first project");
      await finished(1);
      await send("/agents");
      await panel.waitFor();
      await byTask("agent task first project").waitFor();
      assert.equal(requests.length, 1, "/agents must not reach the model");
      await close();

      // The full workflow below also needs plan mode and permanent deletion.
      if (process.env.TASK_SMOKE) {
        await send("/tasks");
        await page.getByRole("button", { name: /查看全部任务/ }).click();
        await byTask("agent task first project").waitFor();
        const size = await panel.boundingBox();
        assert.equal(await button(panel, "刷新任务").count(), 0);
        assert(await taskList.isVisible());
        assert.deepEqual(await panel.boundingBox(), size);
        await page.evaluate(() => window.dispatchEvent(new Event("focus")));
        await extra("重命名");
        assert.deepEqual(await panel.boundingBox(), size);
        await button(taskDetails, "取消").click();
        await page.route(
          "**/api/v1/agent-tasks",
          (route) =>
            route.fulfill({
              status: 503,
              json: { error: "task-refresh-failed" },
            }),
          { times: 1 },
        );
        await page.clock.setFixedTime(new Date(Date.now() + 8000));
        await page.evaluate(() => window.dispatchEvent(new Event("focus")));
        const recover = panel.locator('[data-issue="connection.unavailable"]');
        await recover.waitFor();
        assert.equal(await panel.getByText("task-refresh-failed").count(), 0);
        assert(await taskList.isVisible());
        assert.deepEqual(await panel.boundingBox(), size);
        await recover.waitFor({ state: "hidden" });
        const search = panel.getByLabel("搜索任务", { exact: true });
        await search.fill("missing-query-123");
        await taskList.waitFor({ state: "hidden" });
        assert.deepEqual(await panel.boundingBox(), size);
        await button(panel, "清除筛选").click();
        assert.equal(await search.inputValue(), "");
        await byTask("agent task first project").waitFor();
        if (process.env.TASK_SCREENSHOT)
          await panel.screenshot({ path: process.env.TASK_SCREENSHOT });
        await page.setViewportSize({ width: 390, height: 844 });
        await byTask("agent task first project").click();
        await button(taskDetails, "更多操作").click();
        await page.keyboard.press("Escape");
        await button(panel, "返回列表").click();
        assert(await taskList.isVisible());
        assert(await panel.evaluate((el) => el.scrollWidth <= el.clientWidth));
        await close();
        await box.fill("/");
        for (const key of ["side", "btw", "subagents", "ps", "stop"]) {
          assert(await l("#slash-" + key).isEnabled());
        }
        await page.evaluate(() => localStorage.setItem("webui-language", "en"));
        await page.emulateMedia({ colorScheme: "dark" });
        await page.reload();
        const englishBox = page.getByLabel("Message", { exact: true });
        await englishBox.fill("/agents");
        await englishBox.press("Enter");
        const englishPanel = page.getByRole("dialog", {
          name: "Agent command center",
        });
        await englishPanel.locator(".agent-task-list button").first().click();
        const footer = englishPanel.locator(".task-footer");
        await footer.waitFor();
        assert(
          await footer.evaluate(
            (el) =>
              el.scrollWidth <= el.clientWidth &&
              new Set(
                [...el.children]
                  .filter((b) => b.tagName === "BUTTON")
                  .map((b) => b.offsetTop),
              ).size === 1,
          ),
        );
        if (process.env.TASK_SCREENSHOT)
          await englishPanel.screenshot({
            path: process.env.TASK_SCREENSHOT + ".mobile.png",
          });
        console.log(
          "Task activity → center, mobile navigation and contextual commands OK",
        );
        return;
      }
      await page.getByTitle("添加项目", { exact: true }).click();
      await button(page, "project-other").click();
      await button(page, "选择此文件夹").click();
      await page.getByText("确认并添加").click();
      await l(".projectForm").waitFor({ state: "detached" });

      await send("/plan agent task second project");
      await Promise.race([
        secondStarted.promise,
        page.waitForTimeout(10000).then(() => {
          throw Error(
            "Plan mode required; run TASK_SMOKE=1 for CLI without /plan",
          );
        }),
      ]);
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
      await page.getByText("Choose a format for the agent fixture").waitFor();
      await page.getByRole("button", { name: /表格 · 按字段排列/ }).click();
      await button(page, "提交").click();
      await finished(3);

      await openAgents();
      await byTask("agent task first project").waitFor();
      await byTask("agent task second project").waitFor();
      assert.equal(await taskList.getByRole("heading").count(), 2);
      assert.equal(await panel.locator("select").count(), 0);
      await pickChoice(page, button(panel, "任务排序"), { key: "name" });
      await pickChoice(page, button(panel, "按项目筛选"), { key: cwd });
      await byTask("agent task second project").waitFor({ state: "hidden" });
      await pickChoice(page, button(panel, "按项目筛选"), {
        label: "所有项目",
      });
      await pickChoice(page, button(panel, "分组"), { key: "directory" });
      assert.equal(await taskList.getByRole("heading").count(), 2);
      await pickChoice(page, button(panel, "分组"), { key: "model" });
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
      await extra("归档");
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

      // The selected task is not the open conversation. Cancel leaves the
      // native title alone; confirming affects only that selected task.
      const reloadTitle = "Renamed task in native history";
      await byTask("agent task to interrupt").click();
      await extra("重命名");
      const rename = taskDetails.getByRole("form", { name: "重命名任务" });
      await rename.getByLabel("任务新标题").fill("discard this edit");
      await button(rename, "取消").click();
      assert.equal(await byTask("discard this edit").count(), 0);
      await extra("重命名");
      await rename.getByLabel("任务新标题").fill(reloadTitle);
      const savedName = page.waitForResponse(
        (r) =>
          r.url().endsWith("/api/v1/action") &&
          r.request().postDataJSON()?.op === "rename",
      );
      await button(rename, "确认重命名").click();
      const saved = await savedName;
      assert.equal(saved.status(), 200);
      const source = saved.request().postDataJSON();
      assert.equal(source.text, reloadTitle);
      assert.equal(source.cwd, cwd);
      await byTask(reloadTitle).click();

      await extra("从末尾创建分支");
      const fork = taskDetails.getByRole("form", { name: "创建会话分支" });
      await button(fork, "取消").click();
      assert.equal(await button(panel, "打开新分支").count(), 0);
      await extra("从末尾创建分支");
      const receiptRoute = "**/api/v1/receipt";
      let forkWrites = 0;
      const countForks = (r) => {
        if (
          r.url().endsWith("/api/v1/action") &&
          r.postDataJSON()?.op === "fork"
        )
          forkWrites++;
      };
      page.on("request", countForks);
      const createdFork = page.waitForResponse(
        (r) =>
          r.url().endsWith("/api/v1/action") &&
          r.request().postDataJSON()?.op === "fork",
      );
      // Let the authentic browser request reach the real app, then simulate
      // losing its response in the client (without replaying the request).
      await page.evaluate(() => {
        const fetchOriginal = window.fetch.bind(window);
        window.fetch = async (input, init) => {
          const response = await fetchOriginal(input, init);
          if (
            typeof input === "string" &&
            input.endsWith("/api/v1/action") &&
            typeof init?.body === "string" &&
            JSON.parse(init.body).op === "fork"
          ) {
            window.fetch = fetchOriginal;
            await response.arrayBuffer();
            throw new TypeError("fixture lost the fork response");
          }
          return response;
        };
      });
      await page.route(receiptRoute, (route) =>
        route.fulfill({ status: 503, json: { error: "fixture lost receipt" } }),
      );
      await button(fork, "确认创建分支").click();
      const created = await createdFork;
      assert.equal(created.status(), 200);
      assert.equal(created.request().postDataJSON().threadId, source.threadId);
      assert.equal(created.request().postDataJSON().cwd, cwd);
      await button(panel, "核对任务操作回执").waitFor();
      await close();
      await openAgents();
      await page.unroute(receiptRoute);
      const recovered = page.waitForResponse(
        (r) => r.ok() && r.url().endsWith("/api/v1/receipt"),
      );
      await button(panel, "核对任务操作回执").click();
      await button(panel, "打开新分支").waitFor();
      const { threadId: branchId } = await (await recovered).json();
      assert(branchId && branchId !== source.threadId);
      await button(panel, "打开新分支").click();
      assert.equal(forkWrites, 1);
      page.off("request", countForks);
      await l(".scroll")
        .getByText("agent task to interrupt", { exact: true })
        .waitFor();

      // Use the existing worktree preview/confirmation for the selected
      // repository. Closing the panel must restore the prior conversation.
      await box.fill("keep this branch draft");
      await openAgents();
      // A native fork inherits the title; either result is in this repo.
      await byTask(reloadTitle).first().click();
      const treeInventory = page.waitForResponse(
        (r) => r.ok() && r.url().endsWith("/api/v1/worktrees"),
      );
      await button(taskDetails, "打开项目工作树").click();
      assert.equal((await treeInventory).request().postDataJSON().cwd, cwd);
      const tree = page.getByRole("dialog", { name: "任务工作树" });
      await button(tree, "新建工作树").click();
      await tree.getByLabel("新分支名").waitFor();
      await pickChoice(page, button(tree, "基线分支"), {
        key: "refs/heads/main",
      });
      await tree.getByLabel("新分支名").fill("from-task");
      await button(tree, "预览创建").click();
      await tree.getByText("创建独立工作树").waitFor();
      await close();
      await panel.waitFor();
      await close();
      assert.equal(await box.inputValue(), "keep this branch draft");
      const branchTitle = "Delete only the selected task branch";
      await send("/rename " + branchTitle);
      await page.getByText(branchTitle, { exact: true }).first().waitFor();

      // After restarting the Web service, both records come from native
      // history, not temporary task-center state.
      await restart();
      const readback = page.waitForResponse(
        (r) => r.ok() && r.url().endsWith("/api/v1/agent-tasks"),
      );
      await openAgents();
      const { items } = await (await readback).json();
      assert(
        items.some(
          (item) =>
            item.id === source.threadId &&
            item.name === reloadTitle &&
            item.cwd === cwd,
        ),
      );
      assert(items.some((item) => item.id === branchId && item.cwd === cwd));
      const removing = panel.getByRole("region", { name: "永久删除任务对话" });
      const openDelete = () => extra("永久删除任务对话");
      const confirmDelete = button(removing, "确认永久删除");
      const deletedCall = (op) =>
        page.waitForResponse(
          (r) =>
            r.url().endsWith("/api/v1/thread-delete") &&
            r.request().postDataJSON()?.op === op,
        );
      await byTask(branchTitle).click();
      await button(taskDetails, "打开对话").click();
      await box.fill("do not delete this branch draft");
      await openAgents();
      await byTask(branchTitle).click();
      const checked = deletedCall("preview");
      await openDelete();
      assert.equal((await (await checked).json()).threadId, branchId);
      await removing
        .getByText("请先保存或移走这条会话的未发送草稿", { exact: true })
        .waitFor();
      assert(await confirmDelete.isDisabled());
      await button(removing, "取消").click();
      await close();
      assert.equal(await box.inputValue(), "do not delete this branch draft");
      await box.fill("");

      await openAgents();
      await byTask(reloadTitle).click();
      await button(taskDetails, "打开对话").click();
      await box.fill("keep the independent source draft");
      await openAgents();
      await byTask(branchTitle).click();
      await openDelete();
      await confirmDelete.waitFor();
      await button(removing, "取消").click();
      await byTask(branchTitle).waitFor();
      await openDelete();
      const removed = deletedCall("apply");
      await confirmDelete.click();
      const deleted = await removed;
      assert.equal(deleted.status(), 200, await deleted.text());
      assert.deepEqual((await deleted.json()).deleted, [branchId]);
      await panel
        .getByRole("status")
        .filter({ hasText: "对话已永久删除" })
        .waitFor();
      await byTask(branchTitle).waitFor({ state: "hidden" });
      await byTask(reloadTitle).waitFor();
      await close();
      assert.equal(await box.inputValue(), "keep the independent source draft");
      await restart();
      const postDelete = page.waitForResponse(
        (r) => r.ok() && r.url().endsWith("/api/v1/agent-tasks"),
      );
      await openAgents();
      const remaining = (await (await postDelete).json()).items;
      assert(remaining.some((item) => item.id === source.threadId));
      assert(!remaining.some((item) => item.id === branchId));
      assert.equal(
        requests.length,
        4,
        "management actions must not start inference",
      );
      console.log(
        "CLI /agents: cross-project task list, native working and input request, grouping/search, open/new, exact-turn stop, archive, project isolation, native rename/fork, lost receipt recovery, worktree preview and draft-aware native task deletion OK",
      );
    },
    async ({ root, home, cwd }) => {
      const git = (...args) =>
        execFileSync(
          "git",
          [
            "-c",
            "user.name=Agent test",
            "-c",
            "user.email=agent@example.invalid",
            ...args,
          ],
          {
            cwd,
            env: {
              HOME: root,
              PATH: process.env.PATH,
              GIT_CONFIG_NOSYSTEM: "1",
            },
          },
        );
      git("init", "-qb", "main");
      git("commit", "--allow-empty", "-qm", "Fixture branch");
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
