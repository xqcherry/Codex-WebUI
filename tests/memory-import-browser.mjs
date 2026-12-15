import assert from "node:assert/strict";
import { createServer } from "node:http";
import { once } from "node:events";
import { access, mkdir, readFile, unlink, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { localBrowser } from "./local-browser.mjs";

let network = 0;
const server = createServer((_req, res) => {
  network++;
  res.writeHead(503).end();
}).listen(0, "127.0.0.1");
await once(server, "listening");

const source = ".claude/projects/local-notes";
const resources = "extensions/external_agent_import/resources";
const key = "local-notes";
const privateText = "PRIVATE PROJECT MEMORY CONTENT";
const transcriptText = "PRIVATE ORIGINAL TRANSCRIPT";
const original = "# Memory\n" + privateText + "\n";
const topic = "Topics/release.md";
const unrelated = "# Other project's memory\n";
function noRaw(value) {
  const text = typeof value === "string" ? value : JSON.stringify(value);
  assert(!text.includes(privateText));
  assert(!text.includes(transcriptText));
  assert(!text.includes("foreign-key"));
}

try {
  await localBrowser(
    async ({ cwd, home, page }) => {
      const root = dirname(home);
      const scope = (version) => join(home, version, resources, key);
      const put = (path, text) =>
        writeFile(join(root, source, "memory", path), text);
      const missing = (path) =>
        assert.rejects(access(path), { code: "ENOENT" });
      const config = await readFile(join(home, "config.toml"), "utf8");
      const message = page.getByLabel("消息", { exact: true });
      await message.fill("/import");
      await message.press("Enter");
      await page
        .getByRole("dialog", { name: "项目迁移", exact: true })
        .getByRole("button", { name: "项目记忆迁移", exact: true })
        .click();
      const dialog = page.getByRole("dialog", {
        name: "项目记忆迁移",
        exact: true,
      });
      await dialog.waitFor();
      const button = (name) =>
        dialog.getByRole("button", { name, exact: true });
      const action = async (op, name, status = 200) => {
        const pending = page.waitForResponse(
          (r) =>
            new URL(r.url()).pathname === "/api/v1/memory-import" &&
            r.request().postDataJSON()?.op === op,
        );
        await button(name).click();
        const result = await pending;
        assert.equal(result.status(), status, await result.text());
        const data = await result.json();
        noRaw(data);
        return data;
      };
      const scan = () => action("scan", "扫描项目记忆");
      const preview = () => action("preview", "预览记忆迁移");
      const apply = (status) => action("apply", "确认迁移记忆", status);
      assert.deepEqual((await scan()).rows, [{ key, count: 2 }]);
      const first = await preview();
      assert.equal(first.cwd, cwd);
      assert.equal(first.target, scope("memories_v2"));
      assert.deepEqual(
        first.files.map((f) => f.path),
        ["MEMORY.md", topic],
      );
      assert.equal(first.replacing, false);
      noRaw(await dialog.innerText());
      await button("取消预览").click();
      await missing(scope("memories_v2"));

      await preview();
      await put("MEMORY.md", original + "Updated\n");
      assert.match((await apply(409)).error, /已变化/);
      await missing(scope("memories"));
      await missing(scope("memories_v2"));
      await scan();
      await preview();
      assert.deepEqual(await apply(), { imported: true, key, count: 2 });
      for (const version of ["memories", "memories_v2"]) {
        assert.equal(
          await readFile(join(scope(version), "MEMORY.md"), "utf8"),
          original + "Updated\n",
        );
        assert.equal(
          await readFile(join(scope(version), topic), "utf8"),
          "# Release notes\n",
        );
        assert.deepEqual(
          JSON.parse(
            await readFile(join(scope(version), "scope.json"), "utf8"),
          ),
          { cwd },
        );
        await missing(join(home, version, resources, "foreign-key"));
      }
      assert.equal(await readFile(join(home, "config.toml"), "utf8"), config);

      await unlink(join(root, source, "memory", topic));
      await put("MEMORY.md", original + "Second version\n");
      assert.deepEqual((await scan()).rows, [{ key, count: 1 }]);
      const update = await preview();
      assert.equal(update.replacing, true);
      assert.deepEqual(update.removed, [topic]);
      const second = await apply();
      assert(second.backup.startsWith(join(home, ".webui-memory-backup-")));
      assert.equal(
        await readFile(
          join(second.backup, "memories_v2", resources, key, topic),
          "utf8",
        ),
        "# Release notes\n",
      );
      await missing(join(scope("memories_v2"), topic));
      assert.equal(
        await readFile(join(scope("memories_v2"), "MEMORY.md"), "utf8"),
        original + "Second version\n",
      );
      assert.equal(
        await readFile(
          join(home, "memories", resources, "unrelated/MEMORY.md"),
          "utf8",
        ),
        unrelated,
      );
      assert.equal(await readFile(join(home, "config.toml"), "utf8"), config);
      assert.equal(network, 0);
      console.log(
        "CLI project memory: scoped Claude Code Markdown via native import and shared history, stale preview rejected, update backed up, unrelated data preserved, models not invoked",
      );
    },
    async ({ root, home, cwd }) => {
      const put = async (rel, content) => {
        const path = join(root, rel);
        await mkdir(dirname(path), { mode: 0o700, recursive: true });
        await writeFile(path, content, { mode: 0o600 });
      };
      const foreign = join(root, "foreign");
      await mkdir(foreign, { mode: 0o700 });
      const transcript = (project) =>
        JSON.stringify({
          cwd: project,
          timestamp: "2026-07-13T00:00:00Z",
          type: "user",
          message: { content: transcriptText },
        }) + "\n";
      await put(source + "/example.jsonl", transcript(cwd));
      await put(source + "/memory/MEMORY.md", original);
      await put(source + "/memory/" + topic, "# Release notes\n");
      await put(
        ".claude/projects/foreign-key/example.jsonl",
        transcript(foreign),
      );
      await put(
        ".claude/projects/foreign-key/memory/MEMORY.md",
        "# Foreign notes\n",
      );
      await put(
        ".codex/memories/" + resources + "/unrelated/MEMORY.md",
        unrelated,
      );
      await put(
        ".codex/memories/" + resources + "/unrelated/scope.json",
        JSON.stringify({ cwd: foreign }),
      );
      await put(
        ".codex/config.toml",
        [
          'model = "gpt-5.4"',
          'model_provider = "fixture"',
          "[model_providers.fixture]",
          'name = "Tripwire"',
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
