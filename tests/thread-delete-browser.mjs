// Real app-server thread/delete, with isolated rollouts and loopback inference.
import assert from "node:assert/strict";
import { once } from "node:events";
import { createServer } from "node:http";
import { appendFile, glob, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { threadByTitle, activeThreadTitle, localBrowser } from "./local-browser.mjs";

const primary = "Independent primary fixture marker";
const question = "First saved side question";
const archivedInput = "Archived session deletion fixture";
const childInput = "Child agent fixture";
let seq = 0;
let spawned = false;
const server = createServer(async (q, r) => {
  if (q.method !== "POST" || q.url !== "/v1/responses")
    return r.writeHead(404).end();
  const body = JSON.parse(Buffer.concat(await Array.fromAsync(q)).toString());
  const input = body.input.filter((v) => v.role === "user").at(-1)
    ?.content?.[0]?.text;
  const id = "delete_fixture_" + ++seq;
  let item = {
    type: "message",
    role: "assistant",
    id: "msg_" + id,
    status: "completed",
    content: [{ type: "output_text", text: "Answer: " + input }],
  };
  if (input === archivedInput && !spawned) {
    spawned = true;
    const ns = body.tools.find((t) =>
      t.tools?.some((f) => f.name === "spawn_agent"),
    );
    assert(ns);
    item = {
      type: "function_call",
      name: "spawn_agent",
      namespace: ns.name,
      id: "fc_" + id,
      call_id: "spawn_" + id,
      status: "completed",
      arguments: JSON.stringify({ message: childInput }),
    };
  }
  r.writeHead(200, { "Content-Type": "text/event-stream" });
  for (const event of [
    { type: "response.created", response: { id } },
    {
      type: "response.output_item.done",
      output_index: 0,
      item,
    },
    { type: "response.completed", response: { id, status: "completed" } },
  ])
    r.write("data: " + JSON.stringify(event) + "\n\n");
  r.end();
}).listen(0, "127.0.0.1");
await once(server, "listening");
try {
  await localBrowser(
    async ({ page, l, home }) => {
      const url = "/api/v1/thread-delete";
      const matches = (r, op, path = url) =>
        new URL(r.url()).pathname === path &&
        r.request().method() === "POST" &&
        r.request().postDataJSON()?.op === op;
      const btn = (name, scope = page) =>
        scope.getByRole("button", { name, exact: true });
      const message = page.getByLabel("消息", { exact: true });
      const side = page.getByRole("dialog", { name: "旁问", exact: true });
      const dialog = page.getByRole("dialog", {
        name: "永久删除对话",
        exact: true,
      });
      const nav = page.locator("aside nav");
      const openRow = (title) => threadByTitle(nav, title).click();
      const active = () => activeThreadTitle(nav);
      const tip = page.getByRole("tooltip");
      async function checkTip(button, name) {
        assert.equal(await button.getAttribute("title"), null);
        await button.hover();
        await tip.waitFor();
        assert.equal(await tip.textContent(), name);
      }
      const answer = (input, scope = l(".scroll")) =>
        scope.getByText("Answer: " + input, { exact: true });
      async function send(input) {
        await message.fill(input);
        await message.press("Enter");
        await answer(input).waitFor();
        await l(".execution").waitFor({ state: "hidden" });
      }
      async function command(cmd, label) {
        await page.keyboard.press("Control+k");
        await page
          .getByLabel("搜索对话与命令", { exact: true })
          .fill(">" + cmd);
        await l(".commands button").filter({ hasText: label }).click();
      }
      async function preview() {
        const res = page.waitForResponse((r) => matches(r, "preview"));
        await command("delete", "永久删除对话");
        return res;
      }
      async function remove() {
        const res = page.waitForResponse((r) => matches(r, "apply"));
        await btn("确认永久删除", dialog).click();
        const response = await res;
        assert.equal(response.status(), 200, await response.text());
        await dialog.waitFor({ state: "hidden" });
        return (await response.json()).deleted;
      }
      async function snapshots() {
        const out = {};
        for (const pattern of [
          "sessions/**/*.jsonl",
          "archived_sessions/*.jsonl",
        ]) {
          for await (const p of glob(pattern, { cwd: home }))
            out[p] = await readFile(join(home, p), "utf8");
        }
        return out;
      }

      const control = "Keep unrelated conversation fixture";
      await send(control);
      const controlTitle = await active();
      assert.equal(controlTitle, control);
      await message.fill("temporary draft");
      const row = threadByTitle(nav, control);
      await row.locator(".draft").waitFor();
      assert.equal(await active(), control);
      await checkTip(row, control);
      await row.click({ button: "right" });
      await tip.waitFor({ state: "hidden" });
      await page.getByRole("menuitem", { name: "收藏对话" }).click();
      const favorite = threadByTitle(nav.locator(".favorites"), control);
      await favorite.locator(".draft").waitFor();
      await checkTip(favorite, control);
      await favorite.press("Shift+F10");
      await tip.waitFor({ state: "hidden" });
      await page.getByRole("menuitem", { name: "取消收藏" }).click();
      await favorite.waitFor({ state: "detached" });
      await message.fill("");
      await row.locator(".draft").waitFor({ state: "hidden" });
      const controlFiles = await snapshots();
      assert.equal(Object.keys(controlFiles).length, 1);
      await btn("新对话").first().click();
      await send(primary);
      const title = await active();
      const root = await preview();
      assert.equal(root.status(), 200, await root.text());
      const info = await root.json();
      const parentPath = Object.keys(await snapshots()).find((p) =>
        p.endsWith(info.threadId + ".jsonl"),
      );
      assert(parentPath);
      const beforeCancel = await snapshots();
      await btn("取消", dialog).click();
      assert.deepEqual(await snapshots(), beforeCancel);

      await appendFile(join(home, parentPath), "\n");
      const { "x-page": token, "x-device": device } = await root
        .request()
        .allHeaders();
      const stale = await page.evaluate(
        async ({ url, token, device, info }) => {
          const r = await fetch(url, {
            method: "POST",
            headers: {
              "Content-Type": "application/json",
              "X-Webui": "1",
              "X-Page": token,
              "X-Device": device,
            },
            body: JSON.stringify({
              op: "apply",
              threadId: info.threadId,
              expected: info.expected,
            }),
          });
          return [r.status, await r.text()];
        },
        { url, token, device, info },
      );
      assert.equal(stale[0], 409, stale[1]);
      assert.match(stale[1], /已变化/);

      await command("fork", "从末尾创建分支");
      const forkTitle = "Independent deletion-test fork";
      await l("aside button.thread").nth(2).waitFor();
      await answer(primary).waitFor();
      await message.fill("/rename " + forkTitle);
      await message.press("Enter");
      await threadByTitle(nav, forkTitle)
        .and(page.locator("[aria-current=page]"))
        .waitFor();
      await openRow(title);
      await answer(primary).waitFor();
      const beforeBlocked = await snapshots();
      const blocked = await preview();
      assert.equal(blocked.status(), 409, await blocked.text());
      assert.match(await blocked.text(), /独立分支/);
      assert.deepEqual(await snapshots(), beforeBlocked);
      await btn("取消", dialog).click();
      await checkTip(threadByTitle(nav, forkTitle), forkTitle);
      await openRow(forkTitle);
      const fork = await preview();
      assert.equal(fork.status(), 200, await fork.text());
      assert.deepEqual(await remove(), [(await fork.json()).threadId]);
      await threadByTitle(nav, forkTitle).waitFor({ state: "detached" });

      await openRow(title);
      await answer(primary).waitFor();
      await command("side", "临时旁问");
      await btn("已保存旁问", side).click();
      const created = page.waitForResponse((r) =>
        matches(r, "createSaved", "/api/v1/side"),
      );
      await btn("新建已保存旁问", side).click();
      const child = await created;
      assert.equal(child.status(), 200, await child.text());
      const childId = (await child.json()).id;
      await side.getByLabel("旁问消息", { exact: true }).fill(question);
      await btn("发送旁问", side).click();
      await answer(question, side).waitFor();
      await btn("停止旁问", side).waitFor({ state: "hidden" });
      const sideBox = side.getByLabel("旁问消息", { exact: true });
      await sideBox.fill("keep this unsent related draft");
      await btn("返回主对话", side).last().click();
      await answer(primary).waitFor();
      await message.fill("/delete");
      const request = page.waitForResponse((r) => matches(r, "preview"));
      await message.press("Enter");
      const withSide = await request;
      assert.equal(withSide.status(), 200, await withSide.text());
      assert.deepEqual(
        (await withSide.json()).members.map(({ id, scope }) => [id, scope]),
        [[childId, "side"]],
      );
      await dialog.getByText(/已保存旁问/).waitFor();
      await dialog
        .getByText("请先保存或移走关联会话的未发送草稿", { exact: true })
        .waitFor();
      assert(await btn("确认永久删除", dialog).isDisabled());
      await btn("取消", dialog).click();
      await command("side", "临时旁问");
      await btn("已保存旁问", side).click();
      await side.locator(".saved-side-item").click();
      assert.equal(
        await sideBox.inputValue(),
        "keep this unsent related draft",
      );
      await sideBox.fill("");
      await btn("返回主对话", side).last().click();
      assert.equal((await preview()).status(), 200);
      assert.deepEqual(
        (await remove()).sort(),
        [info.threadId, childId].sort(),
      );
      assert.deepEqual(await snapshots(), controlFiles);
      await btn("新对话").first().click();
      await send(archivedInput);
      const archivedTitle = await active();
      await command("archive", "归档");
      await threadByTitle(nav, archivedTitle)
        .waitFor({ state: "hidden" });
      await btn("已归档").click();
      await checkTip(threadByTitle(nav, archivedTitle), archivedTitle);
      await openRow(archivedTitle);
      await answer(archivedInput).waitFor();
      const archived = await preview();
      assert.equal(archived.status(), 200, await archived.text());
      const archiveInfo = await archived.json();
      assert.equal(archiveInfo.archived, true);
      assert.deepEqual(
        archiveInfo.members.map(({ scope }) => scope),
        ["child"],
      );
      assert.deepEqual(
        (await remove()).sort(),
        [archiveInfo.threadId, archiveInfo.members[0].id].sort(),
      );
      assert.deepEqual(await snapshots(), controlFiles);
      await btn("返回最近对话").click();
      await openRow(controlTitle);
      await answer(control).waitFor();
      console.log(
        "CLI thread/delete: cancel + stale confirmation retained history, independent fork blocked, fork, saved-side draft guard and archived descendant deletion verified, unrelated history preserved",
      );
    },
    async ({ home }) => {
      await writeFile(
        join(home, "config.toml"),
        [
          'model_provider = "fixture"',
          'model = "m0-offline"',
          'sandbox_mode = "workspace-write"',
          'approval_policy = "on-request"',
          "[agents]",
          "max_depth = 2",
          "[model_providers.fixture]",
          'name = "Loopback"',
          `base_url = "http://127.0.0.1:${server.address().port}/v1"`,
          'wire_api = "responses"',
          "",
        ].join("\n"),
      );
    },
  );
} finally {
  server.closeAllConnections();
  server.close();
}
