// Real native memory configuration, per-thread state and reset in an isolated HOME.
import assert from "node:assert/strict";
import { once } from "node:events";
import { createServer } from "node:http";
import {
  appendFile,
  glob,
  mkdir,
  readdir,
  readFile,
  rm,
  symlink,
  writeFile,
} from "node:fs/promises";
import { DatabaseSync } from "node:sqlite";
import { parse } from "smol-toml";
import { join } from "node:path";
import { localBrowser } from "./local-browser.mjs";

const primary = "Memory configuration fixture";
let seq = 0;
const server = createServer(async (q, r) => {
  if (q.method !== "POST" || q.url !== "/v1/responses")
    return r.writeHead(404).end();
  const body = JSON.parse(Buffer.concat(await Array.fromAsync(q)).toString());
  const input = body.input.filter((v) => v.role === "user").at(-1)
    ?.content?.[0]?.text;
  const id = "memories_fixture_" + ++seq;
  const item = {
    type: "message",
    role: "assistant",
    id: "msg_" + id,
    status: "completed",
    content: [{ type: "output_text", text: "Answer: " + input }],
  };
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
    async ({ page, l, home, cwd }) => {
      const cfg = join(home, "config.toml");
      const url = "/api/v1/memories";
      const matches = (r, op) =>
        new URL(r.url()).pathname === url &&
        r.request().method() === "POST" &&
        r.request().postDataJSON()?.op === op;
      const panel = l(".defaultsPanel");
      const btn = (name, scope = panel) =>
        scope.getByRole("button", { name, exact: true });
      async function request(op, action, status = 200) {
        const [response] = await Promise.all([
          page.waitForResponse((r) => matches(r, op)),
          action(),
        ]);
        assert.equal(response.status(), status, await response.text());
        return response.json();
      }
      const slash = async () => {
        const msg = page.getByLabel("消息", { exact: true });
        await msg.fill("/memories");
        await msg.press("Enter");
      };
      const global = async () => {
        await page.getByRole("button", { name: /设置/ }).first().click();
        await btn("技能与扩展", page).click();
        await btn("本机记忆", page).click();
      };
      const checked = () => panel.getByRole("checkbox");
      const bytes = await readFile(cfg, "utf8");
      const initial = await request("read", global);
      assert.equal(initial.enabled, false);
      await btn("启用本机记忆").click();
      await btn("取消").click();
      assert.equal(await readFile(cfg, "utf8"), bytes);
      await btn("启用本机记忆").click();
      const enabled = await request("enable", () =>
        btn("确认启用本机记忆").click(),
      );
      assert.equal(enabled.enabled, true);
      assert.deepEqual([enabled.use, enabled.generate], [true, true]);
      await panel.getByText("记忆设置已保存", { exact: true }).waitFor();
      await page.keyboard.press("Escape");

      const msg = page.getByLabel("消息", { exact: true });
      await msg.fill(primary);
      await msg.press("Enter");
      await l(".scroll")
        .getByText("Answer: " + primary, { exact: true })
        .waitFor();
      await l(".execution").waitFor({ state: "hidden" });

      const scope = await request("read", slash);
      assert.deepEqual([scope.use, scope.generate], [true, true]);
      await checked().nth(0).uncheck();
      await checked().nth(1).uncheck();
      const saved = await request("save", () => btn("保存记忆设置").click());
      assert.equal(saved.threadUpdated, true);
      await panel.getByText("记忆设置已保存", { exact: true }).waitFor();
      const config = parse(await readFile(cfg, "utf8"));
      assert.equal(config.features.memories, true);
      assert.deepEqual(
        { ...config.memories },
        { use_memories: false, generate_memories: false },
      );
      assert.equal(config.fixture.preserved, 123);
      const threads = await Array.fromAsync(
        glob("sessions/**/*.jsonl", { cwd: home }),
      );
      assert.equal(threads.length, 1);
      const threadId = threads[0].slice(-42, -6);
      const dbs = (await readdir(home)).filter((f) =>
        /^state_\d+\.sqlite$/.test(f),
      );
      assert.equal(dbs.length, 1);
      const db = new DatabaseSync(join(home, dbs[0]), { readOnly: true });
      try {
        assert.equal(
          db
            .prepare("SELECT memory_mode FROM threads WHERE id = ?")
            .get(threadId).memory_mode,
          "disabled",
        );
      } finally {
        db.close();
      }
      const history = await readFile(join(home, threads[0]), "utf8");
      await page.keyboard.press("Escape");

      const reopened = await request("read", slash);
      assert.deepEqual([reopened.use, reopened.generate], [false, false]);
      await checked().nth(0).check();
      await appendFile(cfg, "\n# Concurrent config edit\n");
      const readback = page.waitForResponse((r) => matches(r, "read"));
      const stale = await request(
        "save",
        () => btn("保存记忆设置").click(),
        409,
      );
      assert.match(stale.error, /记忆设置已变化/);
      const refreshed = await (await readback).json();
      assert.equal(await checked().nth(0).isChecked(), true);
      await btn("放弃草稿并采用当前值").click();
      assert.equal(await checked().nth(0).isChecked(), false);
      assert.equal(refreshed.use, false);

      const marker = join(cwd, "local-project-file");
      await writeFile(marker, "preserve project files");
      const roots = ["memories", "memories_v2", "memories_extensions"];
      for (const name of roots.slice(0, 2)) {
        await mkdir(join(home, name, "nested"), { recursive: true });
        await writeFile(
          join(home, name, "nested", "fixture.md"),
          "fixture " + name,
        );
      }
      // The preflight must reject an invalid third root before native reset touches either valid root.
      await rm(join(home, roots[2]), { recursive: true, force: true });
      await symlink(cwd, join(home, roots[2]));
      await btn("清空本机记忆").click();
      await btn("取消").click();
      assert.equal(
        await readFile(join(home, roots[0], "nested", "fixture.md"), "utf8"),
        "fixture memories",
      );
      await btn("清空本机记忆").click();
      const bad = await request(
        "reset",
        () => btn("确认清空本机记忆").click(),
        403,
      );
      assert.equal(bad.issue.code, "config.memoryPath");
      assert.match(bad.error, /目录路径或权限异常/);
      assert.equal(
        await readFile(join(home, roots[1], "nested", "fixture.md"), "utf8"),
        "fixture memories_v2",
      );
      await rm(join(home, roots[2]));
      await mkdir(join(home, roots[2]), { recursive: true });
      await writeFile(join(home, roots[2], "fixture.md"), "extension memory");
      await page.keyboard.press("Escape");
      await request("read", slash);
      await btn("清空本机记忆").click();
      const reset = await request("reset", () =>
        btn("确认清空本机记忆").click(),
      );
      assert.equal(reset.reset, true);
      assert.deepEqual(
        await Promise.all(roots.map((name) => readdir(join(home, name)))),
        [[], [], []],
      );
      assert.equal(await readFile(marker, "utf8"), "preserve project files");
      assert.equal(await readFile(join(home, threads[0]), "utf8"), history);
      await panel.getByText("本机记忆已清空", { exact: true }).waitFor();
      await page.keyboard.press("Escape");
      await mkdir(join(cwd, ".codex"), { mode: 0o700 });
      await writeFile(
        join(cwd, ".codex", "config.toml"),
        "[memories]\ngenerate_memories = true\n",
        { mode: 0o600 },
      );
      const scoped = await request("read", slash);
      assert.equal(scoped.generate, true);
      assert.equal(scoped.locked[2], true);
      await checked().nth(1).waitFor();
      assert.equal(await checked().nth(1).isDisabled(), true);
      await page.keyboard.press("Escape");
      const user = await request("read", global);
      assert.equal(user.generate, false);
      console.log(
        "CLI /memories: opt-in, native defaults and thread mode, project override, stale confirmation, cancel, checked reset, and preserved chat history OK",
      );
    },
    async ({ home, cwd }) => {
      await writeFile(
        join(home, "config.toml"),
        [
          'model_provider = "fixture"',
          'model = "gpt-5.4"',
          "[model_providers.fixture]",
          'name = "Loopback"',
          'base_url = "http://127.0.0.1:' + server.address().port + '/v1"',
          'wire_api = "responses"',
          "[fixture]",
          "preserved = 123",
          "[projects." + JSON.stringify(cwd) + "]",
          'trust_level = "trusted"',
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
