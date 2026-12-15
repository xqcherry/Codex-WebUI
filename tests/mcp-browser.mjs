import { localBrowser } from "./local-browser.mjs";
import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import assert from "node:assert/strict";
const calls = [];
import { createServer } from "node:http";
const server = createServer(async (req, res) => {
  if (req.method !== "POST") {
    res.writeHead(405).end();
    return;
  }
  let body = "";
  for await (const c of req) body += c;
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
          capabilities: { tools: {} },
          serverInfo: { name: "test", version: "1.0" },
        }
      : {
          tools: [
            {
              name: "hello",
              description: "test",
              inputSchema: { type: "object", properties: {} },
            },
          ],
        };
  res.writeHead(200, { "Content-Type": "application/json" });
  res.end(JSON.stringify({ jsonrpc: "2.0", id, result }));
});
await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
try {
  await localBrowser(async ({ page, cwd, l, click }) => {
    const path = join(cwd, "../.codex/config.toml");
    const raw = '[custom]\nsecret="hidden-value"\n';
    await writeFile(path, raw, { mode: 0o600 });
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
    await button("更多操作");
    await page.getByRole("menuitem", { name: "刷新服务" }).click();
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
    await button("确认新增");
    await panel.getByText("trial · 已停用").waitFor();
    await button("启用");
    await button("确认启用");
    await panel.getByText("trial · 已配置").waitFor();
    await click("关闭");
    await open();
    await panel.getByText("trial · 已配置").waitFor();
    assert.deepEqual(calls, []);
    assert(!(await panel.innerText()).includes("hidden-value"));
    await button("检查连接");
    await panel.getByText(/已发现 1 个工具/).waitFor();
    await panel.locator("article summary").click();
    await panel.getByText("hello", { exact: true }).waitFor();
    assert(calls.includes("initialize") && calls.includes("tools/list"));
    assert(!calls.includes("tools/call"));
    await button("停用");
    await button("确认停用");
    await panel.getByText("trial · 已停用").waitFor();
    const saved = await readFile(path, "utf8");
    assert(saved.startsWith(raw) && saved.includes("enabled = false"));
    console.log(
      "Chromium MCP add/enable/reopen/check/disable; native MCP handshake, no implicit catalog or tool calls OK",
    );
  });
} finally {
  server.close();
}
