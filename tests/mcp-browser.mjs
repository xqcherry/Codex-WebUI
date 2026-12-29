import { localBrowser } from "./local-browser.mjs";
import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import assert from "node:assert/strict";
const calls = [];
let modelTurns = 0;
import { createServer } from "node:http";
const server = createServer(async (req, res) => {
  if (req.method !== "POST") {
    res.writeHead(405).end();
    return;
  }
  let body = "";
  for await (const c of req) body += c;
  if (req.url === "/v1/responses") {
    modelTurns++;
    const id = "fixture_reply";
    res.writeHead(200, { "Content-Type": "text/event-stream" });
    for (const event of [
      { type: "response.created", response: { id } },
      {
        type: "response.output_item.done",
        output_index: 0,
        item: {
          type: "message",
          role: "assistant",
          id: "fixture_message",
          status: "completed",
          content: [{ type: "output_text", text: "MCP fixture session" }],
        },
      },
      { type: "response.completed", response: { id, status: "completed" } },
    ])
      res.write("data: " + JSON.stringify(event) + "\n\n");
    res.end();
    return;
  }
  const { method, id, params } = JSON.parse(body);
  calls.push(method);
  if (id === undefined) {
    res.writeHead(202).end();
    return;
  }
  const result =
    method === "initialize"
      ? {
          protocolVersion: params.protocolVersion,
          capabilities: { tools: {}, resources: {} },
          serverInfo: { name: "test", version: "1.0" },
        }
      : method === "tools/list"
        ? {
            tools: [
              {
                name: "hello",
                description: "test",
                inputSchema: { type: "object", properties: {} },
              },
            ],
          }
        : method === "resources/list"
          ? {
              resources: [
                {
                  name: "Fixture resource",
                  uri: "fixture://resource?secret=never-show-resource-query",
                  description: "Read-only resource metadata",
                },
              ],
            }
          : method === "resources/templates/list"
            ? {
                resourceTemplates: [
                  { name: "Fixture template", uriTemplate: "fixture://{name}" },
                ],
              }
            : {};
  res.writeHead(200, { "Content-Type": "application/json" });
  res.end(JSON.stringify({ jsonrpc: "2.0", id, result }));
});
await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
const raw = `model_provider = "fixture"
model = "m0-offline"
[model_providers.fixture]
name = "Fixture"
base_url = "http://127.0.0.1:${server.address().port}/v1"
wire_api = "responses"
[custom]
secret="hidden-value"
`;
try {
  await localBrowser(
    async ({ page, cwd, l, click }) => {
      const path = join(cwd, "../.codex/config.toml");
      const button = (name) =>
        page.getByRole("button", { name, exact: true }).click();
      const panel = l(".defaultsPanel");
      const open = async () => {
        await page.getByRole("button", { name: /设置/ }).click();
        await page
          .getByRole("button", { name: "技能与扩展", exact: true })
          .click();
        await button("MCP 服务配置");
      };
      await open();
      await panel.locator(".config-path").waitFor();
      assert.equal(
        await panel.getByRole("button", { name: "更多操作" }).count(),
        0,
      );
      await panel.getByText("新增 HTTP 服务").click();
      await page.getByLabel("服务名称").fill("trial");
      const field = page.getByLabel("服务地址");
      await field.fill("https://user:secret@example.invalid/");
      await button("预览新增");
      await panel.getByText(/不含凭据/).waitFor();
      const url = "http://127.0.0.1:" + server.address().port + "/mcp";
      await field.fill(url);
      await button("预览新增");
      await panel.getByText(/默认停用/).waitFor();
      assert.equal(await readFile(path, "utf8"), raw);
      await button(/^确认\s*新增$/);
      await panel.getByText("trial · 已停用").waitFor();
      await button("启用");
      await button(/^确认\s*启用$/);
      await panel.getByText("trial · 已配置").waitFor();
      await click("关闭");
      await open();
      await panel.getByText("trial · 已配置").waitFor();
      assert.deepEqual(calls, []);
      assert(!(await panel.innerText()).includes("hidden-value"));
      let checks = 0;
      await page.route("**/api/v1/mcp", async (route) => {
        if (route.request().postDataJSON().op !== "check")
          return route.continue();
        ++checks;
        await route.fulfill({
          status: 422,
          json: {
            issue: { code: "integration.mcpAuth" },
            error: "never expose this",
          },
        });
      });
      await button("检查连接");
      const problem = panel.locator(
        'article [data-issue="integration.mcpAuth"]',
      );
      await problem.waitFor();
      assert(!(await panel.innerText()).includes("never expose this"));
      assert.equal(checks, 1);
      await page.unroute("**/api/v1/mcp");
      await button("检查连接");
      await problem.waitFor({ state: "hidden" });
      await panel.getByText(/已发现 1 个工具/).waitFor();
      await panel.locator("article summary").click();
      await panel.getByText("hello", { exact: true }).waitFor();
      assert(calls.includes("initialize") && calls.includes("tools/list"));
      assert(!calls.includes("tools/call"));
      const enabled = await readFile(path, "utf8");
      await click("关闭");
      await page.route("**/api/v1/action", (route) => {
        throw Error(
          "MCP inventory must not start a model turn: " + route.request().url(),
        );
      });
      const inventory = page.getByRole("dialog", {
        name: "MCP 服务清单",
        exact: true,
      });
      const box = page.getByLabel("消息", { exact: true });
      const run = async (command) => {
        await box.fill(command);
        await box.press("Enter");
        await inventory.getByText("trial", { exact: true }).waitFor();
      };
      calls.length = 0;
      await run("/mcp");
      assert.match(await inventory.innerText(), /已连接 · 工具数 1/);
      assert.equal(
        await inventory.getByText("hello", { exact: true }).count(),
        0,
      );
      assert(calls.includes("tools/list"));
      assert(!calls.some((method) => method.startsWith("resources/")));
      await page.keyboard.press("Escape");
      calls.length = 0;
      const detailed = page.waitForResponse(
        (r) =>
          r.ok() &&
          r.url().endsWith("/mcp-inventory") &&
          r.request().postDataJSON()?.detail === "verbose",
      );
      await run("/mcp verbose");
      for (const value of ["hello", "Fixture resource", "Fixture template"])
        await inventory.getByText(value, { exact: true }).waitFor();
      assert(calls.includes("resources/list"));
      assert(calls.includes("resources/templates/list"));
      assert(!calls.includes("resources/read"));
      assert(!calls.includes("tools/call"));
      assert(
        !(await inventory.innerText()).includes("never-show-resource-query"),
      );
      assert.equal(await readFile(path, "utf8"), enabled);
      assert(
        !(await (await detailed).text()).includes("never-show-resource-query"),
      );
      assert.equal(modelTurns, 0);

      await page.keyboard.press("Escape");
      await page.unroute("**/api/v1/action");
      await box.fill("Open a fixture session");
      await box.press("Enter");
      await l(".scroll")
        .getByText("MCP fixture session", { exact: true })
        .waitFor();
      await l(".execution").waitFor({ state: "hidden" });
      const scoped = page.waitForResponse(
        (r) =>
          r.ok() &&
          r.url().endsWith("/mcp-inventory") &&
          typeof r.request().postDataJSON()?.threadId === "string",
      );
      await run("/mcp verbose");
      await inventory.getByText("当前会话", { exact: true }).waitFor();
      await inventory.getByText("Fixture resource", { exact: true }).waitFor();
      const response = await scoped;
      const headers = await response.request().allHeaders();
      const denied = await page.request.post(response.url(), {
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
        data: { detail: "verbose", threadId: crypto.randomUUID() },
      });
      assert.equal(denied.status(), 404);
      assert.equal(modelTurns, 1);
      await inventory
        .getByRole("button", { name: "MCP 服务配置", exact: true })
        .click();
      await button("停用");
      await button(/^确认\s*停用$/);
      await panel.getByText("trial · 已停用").waitFor();
      const saved = await readFile(path, "utf8");
      assert(saved.startsWith(raw) && saved.includes("enabled = false"));
      console.log(
        "CLI MCP summary/verbose: native tool, resource and template catalogs without invocation; settings and config isolation OK",
      );
    },
    ({ home }) => writeFile(join(home, "config.toml"), raw, { mode: 0o600 }),
  );
} finally {
  server.close();
}
