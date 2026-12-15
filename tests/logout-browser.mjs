// Real CLI with a disposable stored fixture account, Chromium and loopback inference.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { once } from "node:events";
import { writeFile, readFile, access } from "node:fs/promises";
import { createServer } from "node:http";
import { join } from "node:path";
import { codexLauncher } from "../apps/bff/compat.mts";
import { localBrowser } from "./local-browser.mjs";

const started = Promise.withResolvers(),
  finish = Promise.withResolvers();
const ownRequests = [];
const server = createServer(async (req, res) => {
  if (req.method !== "POST" || req.url !== "/v1/responses")
    return res.writeHead(404).end();
  ownRequests.push(
    JSON.parse(Buffer.concat(await Array.fromAsync(req)).toString()),
  );
  const id = "resp_logout_fixture";
  res.writeHead(200, { "Content-Type": "text/event-stream" });
  function send(event) {
    res.write("data: " + JSON.stringify(event) + "\n\n");
  }
  send({ type: "response.created", response: { id } });
  started.resolve();
  await finish.promise;
  send({
    type: "response.output_item.done",
    output_index: 0,
    item: {
      type: "message",
      role: "assistant",
      id: "msg_logout_fixture",
      status: "completed",
      content: [
        { type: "output_text", text: "A reply retained after sign-out" },
      ],
    },
  });
  send({ type: "response.completed", response: { id, status: "completed" } });
  res.end();
}).listen(0, "127.0.0.1");
await once(server, "listening");
try {
  await localBrowser(
    async ({ page, home, l }) => {
      const auth = join(home, "auth.json");
      const before = await readFile(auth);
      const button = (name) => page.getByRole("button", { name, exact: true });
      const dialog = page.getByRole("dialog", {
        name: "退出 Codex 账号",
        exact: true,
      });
      const box = page.getByLabel("消息", { exact: true });
      const reply = l(".scroll").getByText("A reply retained after sign-out", {
        exact: true,
      });
      const settings = () =>
        l("aside")
          .getByRole("button", { name: /^设置(?: |$)/ })
          .click();
      const fromSettings = () =>
        page
          .getByRole("dialog", { name: "设置", exact: true })
          .getByRole("button", { name: /退出 Codex 账号/ })
          .click();
      const fromPalette = async () => {
        await page.keyboard.press("Control+k");
        await page
          .getByLabel("搜索对话与命令", { exact: true })
          .fill(">logout");
        await l(".commands button")
          .filter({ hasText: "退出 Codex 账号" })
          .click();
      };
      const logoutResponse = () =>
        page.waitForResponse(
          (r) => new URL(r.url()).pathname === "/api/v1/account-logout",
        );
      const loginRequired = page.getByRole("button", {
        name: "登录 Codex · 历史仍可查看",
        exact: true,
      });
      // An unpaired tab can load the page, but cannot change CLI authentication.
      const outsider = await page.context().browser().newPage();
      await outsider.goto(new URL(page.url()).origin);
      const unpaired = await outsider.evaluate(
        async () =>
          (
            await fetch("/api/v1/account-logout", {
              method: "POST",
              headers: { "Content-Type": "application/json", "X-Webui": "1" },
              body: JSON.stringify({ confirm: true }),
            })
          ).status,
      );
      await outsider.close();
      assert.equal(unpaired, 401);
      assert.deepEqual(await readFile(auth), before);

      await box.fill("/logout");
      await box.press("Enter");
      await dialog.getByRole("button", { name: "取消", exact: true }).click();
      await dialog.waitFor({ state: "hidden" });
      assert.deepEqual(await readFile(auth), before);
      assert.equal(ownRequests.length, 0);

      await box.fill("Write one local logout fixture reply");
      await box.press("Enter");
      await Promise.race([
        started.promise,
        page.waitForTimeout(9000).then(() => {
          throw Error("native model request did not start");
        }),
      ]);
      await settings();
      await fromSettings();
      let response = logoutResponse();
      await button("确认退出 Codex 账号").click();
      assert.equal((await response).status(), 409);
      await dialog
        .getByRole("alert")
        .getByText("请等任务和待处理请求结束后再退出 Codex 账号", {
          exact: true,
        })
        .waitFor();
      assert.deepEqual(await readFile(auth), before);
      await dialog.getByRole("button", { name: "取消", exact: true }).click();
      await page.keyboard.press("Escape");
      finish.resolve();
      await reply.waitFor();
      await l(".execution").waitFor({ state: "hidden" });
      const thread = await l("aside button.thread.active").getAttribute(
        "title",
      );

      const draft = "Keep this unsent draft across account changes";
      await box.fill(draft);
      await fromPalette();
      response = logoutResponse();
      await button("确认退出 Codex 账号").click();
      const result = await response;
      assert.equal(result.status(), 200);
      assert.deepEqual(await result.json(), {
        type: null,
        plan: null,
        loginRequired: true,
      });
      assert.equal(result.headers()["cache-control"], "no-store");
      await dialog
        .getByRole("status")
        .getByText("已退出本机 Codex 账号，WebUI 仍保持配对。", { exact: true })
        .waitFor();
      await assert.rejects(access(auth), { code: "ENOENT" });
      await button("完成").click();
      await loginRequired.waitFor();
      await reply.waitFor();
      assert.equal(await box.inputValue(), draft);
      assert.equal(ownRequests.length, 1);

      await page.reload();
      await loginRequired.waitFor();
      const project = button("project");
      if ((await project.getAttribute("aria-expanded")) !== "true")
        await project.click();
      await page
        .locator("aside button.thread")
        .and(page.getByTitle(thread, { exact: true }))
        .click();
      await reply.waitFor();
      await loginRequired.click();
      await button("开始登录").waitFor();
      assert.equal(
        await page.getByRole("button", { name: /退出 Codex 账号/ }).count(),
        0,
      );
      console.log(
        "CLI /logout: unpaired refusal, cancel and active-turn guard, native credentials removed, in-tab draft preserved, reload can reopen project history OK",
      );
    },
    async ({ root, home }) => {
      await writeFile(
        join(home, "config.toml"),
        [
          'cli_auth_credentials_store = "file"',
          'model = "gpt-5.4"',
          `openai_base_url = "http://127.0.0.1:${server.address().port}/v1"`,
          "analytics.enabled = false",
          "",
        ].join("\n"),
      );
      execFileSync(await codexLauncher(), ["login", "--with-api-key"], {
        cwd: root,
        env: {
          PATH: process.env.PATH,
          HOME: root,
          CODEX_HOME: home,
          LANG: "C.UTF-8",
        },
        input: "sk-fixture-local-only-not-a-real-credential\n",
        stdio: ["pipe", "ignore", "pipe"],
      });
    },
  );
} finally {
  finish.resolve();
  server.closeAllConnections();
  server.close();
}
