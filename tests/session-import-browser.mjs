import assert from "node:assert/strict";
import { createServer } from "node:http";
import { once } from "node:events";
import { appendFile, mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { localBrowser } from "./local-browser.mjs";

const requests = [];
const server = createServer(async (req, res) => {
  if (req.method !== "POST" || req.url !== "/v1/responses")
    return res.writeHead(404).end();
  const body = JSON.parse(Buffer.concat(await Array.fromAsync(req)));
  requests.push(body);
  const id = "response_" + requests.length;
  res.writeHead(200, { "Content-Type": "text/event-stream" });
  const events = [
    { type: "response.created", response: { id } },
    {
      type: "response.output_item.done",
      output_index: 0,
      item: {
        type: "message",
        role: "assistant",
        id: "msg_" + id,
        status: "completed",
        content: [{ type: "output_text", text: "Continued locally" }],
      },
    },
    { type: "response.completed", response: { id, status: "completed" } },
  ];
  for (const event of events)
    res.write("data: " + JSON.stringify(event) + "\n\n");
  res.end();
}).listen(0, "127.0.0.1");
await once(server, "listening");

const claudeSource = ".claude/projects/approved/lesson.jsonl";
const cursorSource = ".cursor/projects/fixture/agent-transcripts/run/run.jsonl";
const initialUser = "Original Claude question";
const initialReply = "Imported first reply, not preview title";
const nextReply = "Imported appended reply";
const cursorReply = "Imported Cursor reply";
const foreignUser = "Foreign private conversation";
const timestamp = (n) => new Date(1783900000000 + n * 60000).toISOString();
const jsonl = (records) =>
  records.map((value) => JSON.stringify(value)).join("\n") + "\n";
const claudeTurn = (cwd, user, answer, n) => [
  { type: "user", cwd, timestamp: timestamp(n), message: { content: user } },
  {
    type: "assistant",
    timestamp: timestamp(n + 1),
    message: { content: [{ type: "text", text: answer }] },
  },
];
const cursorTurn = (cwd, user, answer) => [
  {
    role: "user",
    cwd,
    timestamp_ms: 1783900000000,
    message: {
      content: [
        { type: "text", text: "<user_query>" + user + "</user_query>" },
      ],
    },
  },
  { role: "assistant", message: { content: [{ type: "text", text: answer }] } },
];

try {
  await localBrowser(
    async ({ cwd, home, page, l, restart }) => {
      const root = dirname(home);
      const path = join(root, claudeSource);
      const original = await readFile(path, "utf8");
      const config = await readFile(join(home, "config.toml"), "utf8");
      const dialog = page.getByRole("dialog", {
        name: "历史会话迁移",
        exact: true,
      });
      const migrate = page.getByRole("dialog", {
        name: "项目迁移",
        exact: true,
      });
      const message = page.getByLabel("消息", { exact: true });
      const button = (name, parent = dialog) =>
        parent.getByRole("button", { name, exact: true });
      const checkbox = (filename) =>
        dialog
          .locator(".import-choice")
          .filter({ has: page.getByText(filename, { exact: true }) })
          .getByRole("checkbox");
      const history = (text) => l(".scroll").getByText(text, { exact: true });
      function hidden(raw) {
        const text = JSON.stringify(raw);
        for (const secret of [
          initialReply,
          nextReply,
          cursorReply,
          foreignUser,
          root + "/.claude",
          root + "/.cursor",
        ])
          assert(
            !text.includes(secret),
            "history body or source location leaked during discovery",
          );
      }
      async function openImport() {
        await message.fill("/import");
        await message.press("Enter");
        await button("历史会话迁移", migrate).click();
        await dialog.waitFor();
      }
      async function action(op, label, status = 200) {
        const pending = page.waitForResponse(
          (r) =>
            new URL(r.url()).pathname === "/api/v1/session-import" &&
            r.request().postDataJSON()?.op === op,
        );
        await button(label).click();
        const response = await pending;
        assert.equal(response.status(), status, await response.text());
        const data = await response.json();
        hidden(data);
        return data;
      }
      const scan = () => action("scan", "扫描历史会话");
      const preview = () => action("preview", "预览所选迁移项");
      const apply = (status) => action("apply", "确认迁移会话", status);
      await openImport();
      let result = await scan();
      assert.deepEqual(result.rows.map((r) => [r.file, r.update]).sort(), [
        ["lesson.jsonl", false],
        ["unused.jsonl", false],
      ]);
      assert.deepEqual(result.recent, []);
      await checkbox("lesson.jsonl").check();
      let plan = await preview();
      assert.deepEqual(
        plan.rows.map((r) => r.file),
        ["lesson.jsonl"],
      );
      await button("取消预览").click();
      assert.deepEqual((await scan()).recent, []);
      await checkbox("lesson.jsonl").check();
      await preview();
      await appendFile(path, "\n");
      const stale = await apply(409);
      assert.match(stale.error, /已变化/);
      assert.deepEqual((await scan()).recent, []);
      await writeFile(path, original);
      await scan();
      await checkbox("lesson.jsonl").check();
      await preview();
      result = await apply();
      assert.equal(result.rows.length, 1);
      assert.equal(result.rows[0].done, true, JSON.stringify(result));
      const imported = result.rows[0].threadId;
      assert.match(imported, /^[0-9a-f-]{36}$/);
      assert.equal(requests.length, 0);
      const dedup = await scan();
      assert.deepEqual(
        dedup.rows.map((r) => r.file),
        ["unused.jsonl"],
      );
      assert.deepEqual(
        dedup.recent.map((r) => r.id),
        [imported],
      );

      await appendFile(
        path,
        jsonl(claudeTurn(cwd, "New raw source turn", nextReply, 2)),
      );
      const updated = await scan();
      assert(updated.rows.some((r) => r.file === "lesson.jsonl" && r.update));
      await checkbox("lesson.jsonl").check();
      await preview();
      const sync = await apply();
      assert.equal(sync.rows[0].threadId, imported, JSON.stringify(sync));
      assert.equal(sync.rows[0].done, true);
      assert.equal(requests.length, 0);
      await button("打开会话").click();
      await dialog.waitFor({ state: "hidden" });
      await history(initialReply).waitFor();
      await history(nextReply).waitFor();
      await message.fill("Continue the imported conversation");
      await message.press("Enter");
      await history("Continued locally").waitFor();
      await l(".execution").waitFor({ state: "hidden" });
      assert.equal(requests.length, 1);
      assert(JSON.stringify(requests[0].input).includes(initialReply));
      assert(JSON.stringify(requests[0].input).includes(nextReply));
      await restart();
      const projectButton = page.getByRole("button", {
        name: "project",
        exact: true,
      });
      if ((await projectButton.getAttribute("aria-expanded")) !== "true")
        await projectButton.click();
      await l("aside button.thread").click();
      await history("Continued locally").waitFor();

      await appendFile(
        path,
        jsonl(
          claudeTurn(cwd, "Diverged source turn", "Do not overwrite Codex", 4),
        ),
      );
      await openImport();
      await scan();
      await checkbox("lesson.jsonl").check();
      await preview();
      const diverged = await apply();
      assert.equal(diverged.rows[0].done, false);
      assert(!diverged.rows[0].threadId);
      assert.deepEqual(
        (await scan()).recent.map((r) => r.id),
        [imported],
      );
      await button("打开会话").click();
      await history("Continued locally").waitFor();
      assert.equal(await history("Do not overwrite Codex").count(), 0);

      await openImport();
      await dialog
        .getByLabel("迁移来源", { exact: true })
        .selectOption("cursor");
      const cursor = await scan();
      assert.deepEqual(
        cursor.rows.map((r) => r.file),
        ["run.jsonl"],
      );
      await checkbox("run.jsonl").check();
      await preview();
      const importedCursor = await apply();
      assert.equal(
        importedCursor.rows[0].done,
        true,
        JSON.stringify(importedCursor),
      );
      assert.notEqual(importedCursor.rows[0].threadId, imported);
      await button("打开会话").click();
      await history(cursorReply).waitFor();
      assert.equal(requests.length, 1);
      assert.equal(await readFile(join(home, "config.toml"), "utf8"), config);
      console.log(
        "CLI session migration: Claude Code + Cursor, scoped and stale-preview checked, native dedup/append, divergent history preserved, opened and resumed in browser",
      );
    },
    async ({ root, cwd }) => {
      const write = async (rel, text) => {
        const file = join(root, rel);
        await mkdir(dirname(file), { recursive: true, mode: 0o700 });
        await writeFile(file, text, { mode: 0o600 });
      };
      const foreign = join(root, "other-project");
      await mkdir(foreign, { mode: 0o700 });
      await write(
        claudeSource,
        jsonl(claudeTurn(cwd, initialUser, initialReply, 0)),
      );
      await write(
        ".claude/projects/approved/unused.jsonl",
        jsonl(claudeTurn(cwd, "Unselected session", "Unselected reply", 0)),
      );
      await write(
        ".claude/projects/foreign/secret.jsonl",
        jsonl(claudeTurn(foreign, foreignUser, "Private answer", 0)),
      );
      await write(
        cursorSource,
        jsonl(cursorTurn(cwd, "Original Cursor question", cursorReply)),
      );
      await write(
        ".cursor/projects/fixture/agent-transcripts/run/subagents/worker.jsonl",
        jsonl(cursorTurn(cwd, "Internal subagent", "Internal answer")),
      );
      await write(
        ".codex/config.toml",
        [
          'model = "gpt-5.4"',
          'model_provider = "fixture"',
          "[model_providers.fixture]",
          'name = "Loopback"',
          'base_url = "http://127.0.0.1:' + server.address().port + '/v1"',
          'wire_api = "responses"',
          "",
        ].join("\n"),
      );
    },
  );
} finally {
  server.close();
  await once(server, "close");
}
