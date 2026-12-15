// Real PTYs, isolated HOME, real authenticated BFF. No model requests.
import { chromium } from "playwright";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { execFileSync, spawn } from "node:child_process";
import { once } from "node:events";
import { mkdtemp, mkdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { codexLauncher } from "../apps/bff/compat.mts";
const root = await mkdtemp(join(tmpdir(), "webui-shell-"));
const cwd = join(root, "project"),
  home = join(root, ".codex");
let child, browser;
try {
  await mkdir(cwd);
  await mkdir(home, { mode: 0o700 });
  await writeFile(
    join(cwd, "server.mjs"),
    "import {createServer} from 'node:http';const s=createServer((_,r)=>r.end('local-ok'));s.listen(0,'127.0.0.1',()=>console.log('LISTEN:',s.address().port));",
  );
  const reserved = createServer().listen(0, "127.0.0.1");
  await once(reserved, "listening");
  const env = {
    HOME: root,
    CODEX_HOME: home,
    PATH: process.env.PATH,
    LANG: "C.UTF-8",
    CODEX_BIN: await codexLauncher(),
    PORT: String(reserved.address().port),
  };
  reserved.close();
  await once(reserved, "close");
  child = spawn(process.execPath, ["apps/bff/main.mts"], {
    env,
    stdio: ["ignore", "pipe", "inherit"],
  });
  await once(child.stdout, "data", { signal: AbortSignal.timeout(12000) });
  const [url, code] = execFileSync(process.execPath, ["apps/bff/open.mts"], {
    env,
    encoding: "utf8",
  })
    .trim()
    .split("\n");
  browser = await chromium.launch({ executablePath: process.env.CHROMIUM });
  const page = await browser.newPage();
  page.setDefaultTimeout(9000);
  const l = (s) => page.locator(s);

  try {
    await page.goto(url);
    await l("form input").fill(code.split("：")[1]);
    await l("form button").click();
    await page.getByTitle("添加项目", { exact: true }).click();
    await l(".projectForm input").fill(cwd);
    await l(".projectForm button.solid").click();
    await page.getByText("确认并添加").click();
    await l(".projectForm").waitFor({ state: "detached" });

    const click = (title) => page.getByTitle(title, { exact: true }).click();
    const errors = [];
    page.on("pageerror", (e) => errors.push(e.message));
    let output = "";
    page.on("response", async (res) => {
      if (!res.ok() && res.url().includes("/api/v1/terminal"))
        errors.push("unexpected terminal status " + res.status());
      if (res.url().endsWith("/terminal/read") && res.ok()) {
        const tabs = await res.json().catch(() => []);
        for (const t of tabs) output += t.data.replace(/\x1b\[[0-9;]*m/g, "");
      }
    });
    async function wait(re) {
      for (let i = 0; i < 120; i++) {
        if (re.test(output)) return output.match(re);
        await delay(50);
      }
      assert.fail(
        "missing " + re + " in " + JSON.stringify(output.slice(-350)),
      );
    }
    async function type(text) {
      await l(".pty-pane[data-active=true] .xterm-helper-textarea").focus();
      await page.keyboard.type(text);
      await page.keyboard.press("Enter");
    }
    await page
      .context()
      .grantPermissions(["clipboard-read", "clipboard-write"]);
    await click("项目终端");
    await click("新建终端");
    await type("node server.mjs");
    const port = (await wait(/LISTEN: (\d+)/))[1];
    const serverUrl = "http://127.0.0.1:" + port;
    assert.equal(await (await fetch(serverUrl)).text(), "local-ok");
    await click("重命名终端");
    await page.getByLabel("终端名称").fill("开发服务");
    await l(".shell-panel form").getByText("保存").click();
    await l(".shell-tabs").getByText("开发服务").waitFor();
    await click("新建终端");
    await l(".shell-tabs button").nth(1).waitFor();
    await click("终端分屏");
    await l(".pty-pane").nth(1).waitFor();
    await type("node -i");
    await wait(/Welcome to Node/);
    await type("231*12");
    await wait(/2772/);
    const panel = l(".shell-panel");
    const before = (await panel.boundingBox()).height;
    await page.getByRole("separator", { name: "终端高度" }).press("ArrowUp");
    await page.waitForFunction(
      (h) =>
        document.querySelector(".shell-panel").getBoundingClientRect().height >
        h,
      before,
    );
    await click("最大化终端");
    await click("还原终端");
    await page.keyboard.press("Control+Backquote");
    await l(".shell-panel").waitFor({ state: "hidden" });
    assert.equal(await (await fetch(serverUrl)).text(), "local-ok");
    output = "";
    await page.reload();
    await page.getByTitle("新建项目对话").first().click();
    await click("项目终端");
    await wait(/2772/);
    await l(".shell-tabs button").nth(1).click();
    output = "";
    await type(".exit");
    await wait(/project.*[$#]/);
    await type("sleep 20");
    await page.keyboard.press("Control+c");
    await type("echo $((124+63))");
    await wait(/187/);
    await page.evaluate(() =>
      navigator.clipboard.writeText("echo $((755+42))"),
    );
    await click("粘贴到终端");
    await wait(/755/);
    await l(".pty-pane .xterm-helper-textarea").focus();
    await page.keyboard.press("Enter");
    await wait(/797/);
    await click("搜索终端");
    await page.getByLabel("搜索终端输出").fill("797");
    await page.keyboard.press("Enter");
    await click("复制终端选区");
    await page.waitForFunction(
      async () => (await navigator.clipboard.readText()) === "797",
    );
    await l(".shell-panel form").getByText("取消").click();
    await click("清空终端显示");
    await l(".shell-tabs").getByText("开发服务").click();
    await click("结束终端");
    await page.getByText("确认结束", { exact: true }).click();
    await l(".shell-tabs button").nth(1).waitFor({ state: "hidden" });
    await delay(1000);
    await assert.rejects(fetch(serverUrl));
    await click("结束终端");
    await page.getByText("确认结束", { exact: true }).click();
    await l(".shell-tabs button").waitFor({ state: "hidden" });
    assert.deepEqual(errors, []);
    console.log(
      "xterm split, HTTP service, REPL, rename, hide, replay, Ctrl+C and cleanup OK",
    );
  } catch (e) {
    console.log((await l("body").innerText()).slice(-350));
    throw e;
  }
} finally {
  await browser?.close();
  if (child && child.exitCode === null) {
    child.kill();
    await once(child, "exit");
  }
  await rm(root, { recursive: true, force: true });
}
