// Real attached side chats and cold BFF/app-server recovery. Only inference is a fixture.
import assert from "node:assert/strict";
import { once } from "node:events";
import { createServer } from "node:http";
import { glob, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { localBrowser } from "./local-browser.mjs";

const primary = "Independent primary fixture marker";
const question = "First saved side question";
const followup = "Saved side question after restart";
const bodies = new Map();
const server = createServer(async (q, r) => {
  if (q.method !== "POST" || q.url !== "/v1/responses")
    return r.writeHead(404).end();
  const body = JSON.parse(Buffer.concat(await Array.fromAsync(q)).toString());
  const input = body.input.filter((v) => v.role === "user").at(-1)
    ?.content?.[0]?.text;
  bodies.set(input, body);
  const id = "saved_fixture_" + bodies.size;
  r.writeHead(200, { "Content-Type": "text/event-stream" });
  for (const event of [
    { type: "response.created", response: { id } },
    {
      type: "response.output_item.done",
      output_index: 0,
      item: {
        type: "message",
        role: "assistant",
        id: "msg_" + id,
        status: "completed",
        content: [{ type: "output_text", text: "Answer: " + input }],
      },
    },
    { type: "response.completed", response: { id, status: "completed" } },
  ])
    r.write("data: " + JSON.stringify(event) + "\n\n");
  r.end();
}).listen(0, "127.0.0.1");
await once(server, "listening");
try {
  await localBrowser(
    async ({ page, l, home, restart, cwd }) => {
      const dialog = page.getByRole("dialog", {
        name: "旁问",
        exact: true,
      });
      const btn = (name) => dialog.getByRole("button", { name, exact: true });
      const message = page.getByLabel("消息", { exact: true });
      const sideBox = dialog.getByLabel("旁问消息", { exact: true });
      const result = (target) =>
        dialog.getByText("Answer: " + target, { exact: true });
      const primaryResult = l(".scroll").getByText("Answer: " + primary, {
        exact: true,
      });
      const url = "/api/v1/side";
      const matches = (r, op) =>
        new URL(r.url()).pathname === url &&
        r.request().postDataJSON()?.op === op;
      async function snapshots() {
        const out = {};
        for await (const p of glob("sessions/**/*.jsonl", { cwd: home }))
          out[p] = await readFile(join(home, p), "utf8");
        return out;
      }
      async function open() {
        await page.keyboard.press("Control+k");
        await page.getByLabel("搜索对话与命令", { exact: true }).fill(">side");
        await l(".commands button").filter({ hasText: "临时旁问" }).click();
        await btn("已保存旁问").click();
      }
      async function ask(text) {
        await sideBox.fill(text);
        await btn("发送旁问").click();
        await result(text).waitFor();
        await btn("停止旁问").waitFor({ state: "hidden" });
      }
      await message.fill(primary);
      await message.press("Enter");
      await primaryResult.waitFor();
      await l(".execution").waitFor({ state: "hidden" });
      const title = await l("aside button.thread.active").getAttribute("title");
      const root = await snapshots();
      assert.equal(Object.keys(root).length, 1);
      const parentFile = Object.keys(root)[0];
      await open();
      await dialog.getByText("此对话没有已保存旁问", { exact: true }).waitFor();
      const created = page.waitForResponse((r) => matches(r, "createSaved"));
      await btn("新建已保存旁问").click();
      const createdResponse = await created;
      assert.equal(createdResponse.status(), 200, await createdResponse.text());
      const childId = (await createdResponse.json()).id;
      const parentId = createdResponse.request().postDataJSON().parentId;
      assert.notEqual(childId, parentId);
      // Hold the first saved send before the BFF. The owner, not the
      // mounted tab, must retain both the echo and the next draft.
      const gate = Promise.withResolvers();
      let submissions = 0;
      await page.route("**/api/v1/side", async (route) => {
        const data = route.request().postDataJSON();
        if (data.op === "send" && data.savedId === childId) {
          submissions++;
          await gate.promise;
        }
        await route.continue();
      });
      try {
        await sideBox.fill(question);
        await btn("发送旁问").click();
        const echo = dialog.getByText(question, { exact: true });
        await echo.waitFor();
        assert(!bodies.has(question));
        assert.equal(await sideBox.inputValue(), "");
        await sideBox.fill("next saved draft");
        await btn("临时旁问").click();
        assert.equal(await sideBox.inputValue(), "");
        await sideBox.fill("temporary draft");
        await btn("已保存旁问").click();
        await echo.waitFor();
        assert.equal(await sideBox.inputValue(), "next saved draft");
      } finally {
        gate.resolve();
      }
      await result(question).waitFor();
      await btn("停止旁问").waitFor({ state: "hidden" });
      assert.equal(
        await dialog.getByText(question, { exact: true }).count(),
        1,
      );
      assert.equal(await sideBox.inputValue(), "next saved draft");
      assert.equal(submissions, 1);
      console.log(
        "Saved echo and subsequent draft survived a temporary-tab switch, single dispatch OK",
      );
      const first = await snapshots();
      assert.equal(Object.keys(first).length, 2);
      const childFile = Object.keys(first).find((p) =>
        p.endsWith(childId + ".jsonl"),
      );
      assert(childFile);
      assert(
        first[childFile].includes("<side_conversation>") &&
          first[childFile].includes("Side conversation boundary."),
      );
      assert.equal(first[parentFile], root[parentFile]);
      assert(JSON.stringify(bodies.get(question)?.input).includes(primary));
      await btn("返回主对话").last().click();
      await primaryResult.waitFor();
      assert.equal(await l("aside button.thread").count(), 1);

      // Restart both WebUI and its native stdio runtime, not just React state.
      await restart();
      const project = page.getByRole("button", {
        name: "project",
        exact: true,
      });
      if ((await project.getAttribute("aria-expanded")) !== "true")
        await project.click();
      await l("aside button.thread")
        .and(page.getByTitle(title, { exact: true }))
        .click();
      await primaryResult.waitFor();
      const listing = page.waitForResponse((r) => matches(r, "listSaved"));
      await open();
      const listed = await listing;
      assert.equal(listed.status(), 200);
      assert.deepEqual(
        (await listed.json()).rows.map((r) => r.id),
        [childId],
      );
      // A saved (or main) ID cannot be supplied as a mismatching parent.
      const { "x-page": token, "x-device": device } = await listed
        .request()
        .allHeaders();
      const misbound = await page.evaluate(
        async ({ token, device, url, cwd, parentId, childId }) => {
          const headers = {
            "Content-Type": "application/json",
            "X-Webui": "1",
            "X-Page": token,
            "X-Device": device,
          };
          return Promise.all(
            ["read", "discard"].map(async (op) => {
              const response = await fetch(url, {
                method: "POST",
                headers,
                body: JSON.stringify({ op, parentId, cwd, savedId: childId }),
              });
              return response.status;
            }),
          );
        },
        { token, device, url, cwd, parentId, childId: parentId },
      );
      assert.deepEqual(misbound, [409, 409]);

      await btn(question).click();
      await result(question).waitFor();
      await ask(followup);
      const continued = JSON.stringify(bodies.get(followup)?.input);
      assert(continued.includes(primary));
      assert(continued.includes("Answer: " + question));
      const beforeDelete = await snapshots();
      assert.equal(beforeDelete[parentFile], root[parentFile]);
      assert(beforeDelete[childFile].includes(followup));
      await btn("更多操作").click();
      await btn("删除已保存旁问").click();
      await btn("取消").click();
      await result(followup).waitFor();
      assert.deepEqual(await snapshots(), beforeDelete);
      await btn("更多操作").click();
      await btn("删除已保存旁问").click();
      const deleting = page.waitForResponse((r) => matches(r, "discard"));
      await btn("确认删除旁问").click();
      const removed = await deleting;
      assert.equal(removed.status(), 200, await removed.text());
      await dialog.getByText("此对话没有已保存旁问", { exact: true }).waitFor();
      assert.deepEqual(await snapshots(), root);
      await btn("返回主对话").click();
      await primaryResult.waitFor();
      assert.equal(bodies.size, 3);
      console.log(
        "CLI saved side chat: attached-only list, exact parent binding, cold restart and continued context, cancel and verified child-only delete OK",
      );
    },
    async ({ home }) => {
      await writeFile(
        join(home, "config.toml"),
        [
          'model_provider = "fixture"',
          'model = "gpt-5.4"',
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
