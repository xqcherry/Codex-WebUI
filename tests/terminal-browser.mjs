import { localBrowser, prepareClipboard } from "./local-browser.mjs";
import assert from "node:assert/strict";
import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
await localBrowser(async ({ cwd, page, l, click }) => {
  await writeFile(
    join(cwd, "server.mjs"),
    "import {createServer} from 'node:http';const s=createServer((_,r)=>r.end('local-ok'));s.listen(0,'127.0.0.1',()=>console.log('LISTEN:',s.address().port));",
  );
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
    assert.fail("missing " + re + " in " + JSON.stringify(output.slice(-350)));
  }
  async function type(text) {
    await l(".pty-pane[data-active=true] .xterm-helper-textarea").focus();
    await page.keyboard.type(text);
    await page.keyboard.press("Enter");
  }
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
      document.querySelector(".shell-panel").getBoundingClientRect().height > h,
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
  // A missing Clipboard API must not throw out of the click handler.
  await page.evaluate(() => {
    Object.defineProperty(navigator, "clipboard", {
      configurable: true,
      value: undefined,
    });
  });
  await click("粘贴到终端");
  const blocked = l('.shell-panel [data-issue="operation.clipboardRead"]');
  await blocked.waitFor();
  await page.evaluate(() => delete navigator.clipboard);
  await prepareClipboard(page);
  await page.evaluate(() => navigator.clipboard.writeText("echo $((755+42))"));
  await click("粘贴到终端");
  await wait(/755/);
  await blocked.waitFor({ state: "hidden" });
  await l(".pty-pane .xterm-helper-textarea").focus();
  await page.keyboard.press("Enter");
  await wait(/797/);
  await click("搜索终端");
  await page.getByLabel("搜索终端输出").fill("797");
  await page.keyboard.press("Enter");
  await page.evaluate(() => {
    Object.defineProperty(navigator, "clipboard", {
      configurable: true,
      value: {
        async writeText() {
          throw new DOMException("PRIVATE", "NotAllowedError");
        },
      },
    });
  });
  await click("复制终端选区");
  const denied = l('.shell-panel [data-issue="operation.clipboardWrite"]');
  await denied.waitFor();
  assert(!(await denied.innerText()).includes("PRIVATE"));
  await page.evaluate(() => delete navigator.clipboard);
  await prepareClipboard(page);
  await click("复制终端选区");
  await denied.waitFor({ state: "hidden" });
  await page.waitForFunction(
    async () => (await navigator.clipboard.readText()) === "797",
  );
  await l(".shell-panel form").getByText("取消").click();
  await click("清空终端显示");
  // A permission prompt may resolve after the user switched to a new tab.
  await page.evaluate(() => {
    const pending = Promise.withResolvers();
    window.finishPaste = pending.resolve;
    Object.defineProperty(navigator, "clipboard", {
      value: { readText: () => pending.promise },
    });
  });
  page.on("request", (request) => {
    if (
      request.url().endsWith("/terminal") &&
      request.postData()?.includes("late-paste")
    )
      errors.push("late clipboard content sent to terminal");
  });
  await click("粘贴到终端");
  await l(".shell-tabs").getByText("开发服务").click();
  await page.evaluate(() => window.finishPaste("late-paste"));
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
});
