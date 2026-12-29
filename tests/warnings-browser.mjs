import assert from "node:assert/strict";
import { once } from "node:events";
import { createServer } from "node:http";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { localBrowser } from "./local-browser.mjs";

const primary = "Retain native warning fixture";
const privateRuleMarker = "LocalRuleBodyMustNotAppear";
const badMcp = "warning-fixture-mcp";
let inference = 0;
const server = createServer(async (req, res) => {
  if (req.url === "/broken-mcp") {
    await Array.fromAsync(req);
    return res.writeHead(422).end("McpPrivateBodyMustNotAppear");
  }
  if (req.method !== "POST" || req.url !== "/v1/responses")
    return res.writeHead(404).end();
  await Array.fromAsync(req);
  inference++;
  const id = "warnings-" + inference;
  res.writeHead(200, { "Content-Type": "text/event-stream" });
  for (const event of [
    { type: "response.created", response: { id } },
    {
      type: "response.output_item.done",
      output_index: 0,
      item: {
        type: "message",
        role: "assistant",
        id: "answer-" + id,
        status: "completed",
        content: [{ type: "output_text", text: "Warning fixture answer" }],
      },
    },
    { type: "response.completed", response: { id, status: "completed" } },
  ])
    res.write("data: " + JSON.stringify(event) + "\n\n");
  res.end();
}).listen(0, "127.0.0.1");
await once(server, "listening");

try {
  await localBrowser(
    async ({ page, l, home }) => {
      const panel = l(".warningPanel");
      const msg = page.getByLabel("消息", { exact: true });
      const configWarning = panel
        .locator("summary")
        .filter({ hasText: "Error parsing rules; custom rules not applied." });
      const mcpWarning = panel
        .locator("summary")
        .filter({ hasText: "MCP 服务启动失败" });
      const original = await readFile(join(home, "config.toml"), "utf8");
      const btn = (name, scope = panel) =>
        scope.getByRole("button", { name, exact: true });
      const open = async () => {
        await msg.fill("/warnings");
        await msg.press("Enter");
        await panel.waitFor();
      };
      await open();
      await configWarning.waitFor();
      await configWarning.click();
      await panel.getByText(/rules\/\*\.rules:1/).waitFor();
      await panel
        .locator("pre")
        .getByText(/已隐藏配置摘录/)
        .waitFor();
      assert(!JSON.stringify(await panel.innerText()).includes(home));
      assert(
        !JSON.stringify(await panel.innerText()).includes(privateRuleMarker),
      );
      const actions = btn("警告操作", configWarning.locator("..").locator(".."));
      await page.context().grantPermissions(["clipboard-read","clipboard-write"]);
      await actions.click();
      await panel.getByRole("menuitem", { name: "复制警告" }).click();
      await panel.getByText("已复制").waitFor();
      const copied = await page.evaluate(() => navigator.clipboard.readText());
      assert(copied.includes("已隐藏配置摘录") && !copied.includes(privateRuleMarker));
      await actions.click();
      await panel.getByRole("menuitem", { name: "隐藏警告" }).click();
      await configWarning.waitFor({ state: "hidden" });
      await panel.getByText("警告已全部隐藏").waitFor();
      await page.keyboard.press("Escape");
      await open();
      await panel.getByRole("checkbox", { name: /显示已隐藏.*1/ }).check();
      await configWarning.waitFor();
      await configWarning.click();
      await actions.click();
      await panel.getByRole("menuitem", { name: "恢复警告" }).click();
      await panel
        .getByRole("checkbox", { name: /显示已隐藏.*0/ })
        .click();
      await panel.getByRole("checkbox").waitFor({state:"hidden"});
      await configWarning.waitFor();
      await page.keyboard.press("Escape");

      await msg.fill(primary);
      await msg.press("Enter");
      await l(".scroll")
        .getByText("Warning fixture answer", { exact: true })
        .waitFor();
      await l(".execution").waitFor({ state: "hidden" });
      const incoming = page.waitForResponse(
        (r) =>
          r.url().endsWith("/api/v1/warnings") &&
          r.request().postDataJSON()?.threadId,
      );
      await open();
      const response = await incoming;
      const data = await response.json();
      assert.equal(response.status(), 200);
      assert(
        data.rows.some(
          (row) => row.scope === "global" && row.kind === "config",
        ),
      );
      await mcpWarning.first().waitFor();
      await mcpWarning.first().click();
      await panel.locator("pre").getByText(badMcp, { exact: true }).waitFor();
      const threadScoped = data.rows.filter(
        (row) => row.kind === "mcp" && row.scope === "thread",
      );
      assert(threadScoped.length >= 1);
      assert(!JSON.stringify(data).includes("McpPrivateBodyMustNotAppear"));

      const { "x-page": token, "x-device": device } = await response
        .request()
        .allHeaders();
      const disallowed = await page.evaluate(
        async ({ token, device }) => {
          const response = await fetch("/api/v1/warnings", {
            method: "POST",
            headers: {
              "Content-Type": "application/json",
              "X-Webui": "1",
              "X-Page": token,
              "X-Device": device,
            },
            body: JSON.stringify({
              threadId: "11111111-1111-4111-8111-111111111111",
            }),
          });
          return [response.status, await response.json()];
        },
        { token, device },
      );
      assert.equal(disallowed[0], 404);
      assert.equal(disallowed[1].issue.code, "thread.missing");
      assert.equal(disallowed[1].rows, undefined);
      await page.keyboard.press("Escape");
      await page.getByRole("button", { name: /^设置/ }).first().click();
      await btn("本机诊断", page).click();
      const global = page.waitForResponse(
        (r) =>
          r.url().endsWith("/api/v1/warnings") &&
          !r.request().postDataJSON()?.threadId,
      );
      await btn("CLI 警告", page).click();
      const globalRows = (await (await global).json()).rows;
      assert(globalRows.every((row) => row.scope === "global"));
      assert(
        !globalRows.some((row) =>
          threadScoped.some((thread) => thread.id === row.id),
        ),
      );
      await configWarning.waitFor();
      const oldWarning = globalRows.find((row) => row.kind === "config");
      const native = await page.evaluate(
        async ({ token, device }) => {
          const headers = {
            "Content-Type": "application/json",
            "X-Webui": "1",
            "X-Page": token,
            "X-Device": device,
          };
          const call = async (name, args) => {
            const r = await fetch("/api/v1/" + name, {
              method: "POST",
              headers,
              body: JSON.stringify(args),
            });
            return { status: r.status, value: await r.json() };
          };
          const preview = await call("cli-version", {});
          if (preview.status !== 200) return preview;
          return call("cli-version", { expected: preview.value.expected });
        },
        { token, device },
      );
      assert.equal(native.status, 200, JSON.stringify(native.value));
      assert(native.value.generation > oldWarning.generation);
      const refreshed = page.waitForResponse(
        (r) =>
          r.url().endsWith("/api/v1/warnings") &&
          !r.request().postDataJSON()?.threadId,
      );
      assert.equal(await btn("刷新警告").count(), 0);
      const after = (await (await refreshed).json()).rows.find(
        (row) => row.id === oldWarning.id,
      );
      assert.equal(after.generation, native.value.generation);
      assert(after.count > oldWarning.count);
      assert.equal(await readFile(join(home, "config.toml"), "utf8"), original);
      assert.equal(inference, 1);
      console.log(
        "CLI /warnings: startup config and thread MCP warning, scoped non-disclosure, redaction, hide/restore, and native reload retention OK",
      );
    },
    async ({ home }) => {
      await mkdir(join(home, "rules"), { mode: 0o700 });
      await writeFile(
        join(home, "rules", "fixture.rules"),
        "this fixture is deliberately malformed " + privateRuleMarker + "\n",
      );
      await writeFile(
        join(home, "config.toml"),
        [
          'model_provider = "fixture"',
          'model = "gpt-5.4"',
          "[model_providers.fixture]",
          'name = "Loopback"',
          'base_url = "http://127.0.0.1:' + server.address().port + '/v1"',
          'wire_api = "responses"',
          "[mcp_servers." + badMcp + "]",
          'url = "http://127.0.0.1:' + server.address().port + '/broken-mcp"',
          "startup_timeout_sec = 1",
          "",
        ].join("\n"),
        { mode: 0o600 },
      );
    },
  );
} finally {
  server.closeAllConnections();
  server.close();
}
