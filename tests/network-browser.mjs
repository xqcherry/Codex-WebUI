// Real CLI, real HTTP forwarding route selection, isolated provider and project.
import { chineseUI } from "./chinese-ui.mjs";
import { chromium } from "playwright";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { execFileSync, spawn } from "node:child_process";
import { once } from "node:events";
import { mkdtemp, mkdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { codexLauncher } from "../apps/bff/compat.mts";

const root = await mkdtemp(join(tmpdir(), "webui-network-"));
const home = join(root, ".codex");
const project = join(root, "project");
let server,
  browser,
  failure = false,
  requests = 0;
const proxy = createServer(async (req, res) => {
  if (req.method !== "POST" || req.url !== "http://model.invalid/v1/responses")
    return res.writeHead(404).end();
  for await (const _ of req) {
  }
  requests++;
  if (failure)
    return res.writeHead(407, { "content-type": "application/json" }).end(
      JSON.stringify({
        error: {
          message: "Proxy Authentication Required SECRET_ERROR_FIXTURE",
        },
      }),
    );
  const id = "resp_network";
  res.writeHead(200, { "content-type": "text/event-stream" });
  for (const e of [
    { type: "response.created", response: { id } },
    {
      type: "response.output_item.done",
      output_index: 0,
      item: {
        type: "message",
        role: "assistant",
        id: "msg_network",
        status: "completed",
        content: [{ type: "output_text", text: "proxy-transport-reply" }],
      },
    },
    { type: "response.completed", response: { id, status: "completed" } },
  ])
    res.write("data: " + JSON.stringify(e) + "\n\n");
  res.end();
});
try {
  await mkdir(home, { mode: 0o700 });
  await mkdir(project);
  await writeFile(
    join(home, "config.toml"),
    `
model_provider = "offline"
model = "m0-offline"
[model_providers.offline]
name = "Isolated model"
base_url = "http://model.invalid/v1"
wire_api = "responses"
request_max_retries = 0
stream_max_retries = 0
`,
  );
  await once(proxy.listen(0, "127.0.0.1"), "listening");
  const reserved = createServer().listen(0, "127.0.0.1");
  await once(reserved, "listening");
  const env = {
    HOME: root,
    CODEX_HOME: home,
    CODEX_BIN: await codexLauncher(),
    PATH: process.env.PATH,
    LANG: "C.UTF-8",
    PORT: String(reserved.address().port),
  };
  await new Promise((resolve) => reserved.close(resolve));
  server = spawn(process.execPath, ["apps/bff/main.mts"], {
    env,
    stdio: ["ignore", "pipe", "inherit"],
  });
  await once(server.stdout, "data", { signal: AbortSignal.timeout(15000) });
  const [url, code] = execFileSync(process.execPath, ["apps/bff/open.mts"], {
    env,
    encoding: "utf8",
  })
    .trim()
    .split("\n");
  browser = await chromium.launch({ executablePath: process.env.CHROMIUM });
  const page = await browser.newPage();
  page.setDefaultTimeout(15000);
  const box = page.getByLabel("消息", { exact: true });
  await chineseUI(page);
  await page.goto(url);
  await page.getByLabel("访问密钥").fill(code.split("：")[1]);
  await page.getByRole("button", { name: "连接", exact: true }).click();
  await page.getByTitle("添加项目", { exact: true }).click();
  await page.getByText("手动输入路径", { exact: true }).click();
  await page.getByLabel("本机目录", { exact: true }).fill(project);
  await page.locator(".projectForm button.solid").click();
  await page.getByText("确认并添加").click();
  await page.locator(".projectForm").waitFor({ state: "detached" });
  await page.getByRole("button", { name: /^设置/ }).click();
  await page.getByRole("button", { name: "网络与代理", exact: true }).click();
  await page.getByRole("radio", { name: "手动代理" }).check();
  await page
    .getByLabel("代理地址")
    .fill("http://127.0.0.1:" + proxy.address().port);
  await page.getByRole("button", { name: "保存代理" }).click();
  await page.getByText("当前生效来源：网页手动配置").waitFor();
  await page.keyboard.press("Escape");
  await box.fill("First request through configured proxy");
  await page.getByTitle("发送", { exact: true }).click();
  await page.getByText("proxy-transport-reply", { exact: true }).waitFor();
  assert.equal(requests, 1);
  await page
    .getByText("正在执行…", { exact: false })
    .waitFor({ state: "hidden" });
  failure = true;
  await box.fill("Exercise proxy authentication failure");
  await page.getByTitle("发送", { exact: true }).click();
  await page.getByText("代理要求认证（HTTP 407）", { exact: true }).waitFor();
  await page
    .getByText("正在执行…", { exact: false })
    .waitFor({ state: "hidden" });
  assert.equal(
    await page.getByText("SECRET_ERROR_FIXTURE", { exact: false }).count(),
    0,
  );
  assert.equal(requests, 2);
  await page.getByTitle("停止", { exact: true }).waitFor({ state: "hidden" });
  await page.reload();
  const group = page.getByTitle("~/project", { exact: true });
  await group.waitFor();
  if ((await group.getAttribute("aria-expanded")) !== "true")
    await group.click();
  await page.locator("button.thread").first().click();
  await page.getByText("代理要求认证（HTTP 407）", { exact: true }).waitFor();
  await page.getByRole("button", { name: "打开代理设置" }).click();
  await page.getByText("当前生效来源：网页手动配置").waitFor();
  assert(await page.getByRole("radio", { name: "手动代理" }).isChecked());
  await page.getByRole("radio", { name: /自动/ }).check();
  await page.getByRole("button", { name: "保存代理" }).click();
  const decision = page.getByText("已保存，待应用", { exact: false });
  const automatic = page.getByText("当前生效来源：未配置代理");
  await automatic.or(decision).waitFor();
  if (await decision.isVisible()) {
    await page.getByRole("button", { name: "应用代理" }).click();
  }
  await automatic.waitFor().catch(async (error) => {
    console.error(
      await page.getByRole("region", { name: "网络与代理" }).innerText(),
    );
    throw error;
  });
  assert.equal(requests, 2);
  console.log(
    "Manual proxy → real CLI reply → sanitized HTTP 407 → reload → automatic OK",
  );
} finally {
  await browser?.close();
  if (server && server.exitCode === null) {
    const closed = once(server, "exit");
    server.kill("SIGTERM");
    await closed;
  }
  proxy.close();
  await rm(root, { recursive: true, force: true });
}
