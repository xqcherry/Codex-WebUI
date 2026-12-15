import assert from "node:assert/strict";
import { createServer } from "node:http";
import { once } from "node:events";
import {
  access,
  mkdir,
  readFile,
  symlink,
  unlink,
  writeFile,
} from "node:fs/promises";
import { join } from "node:path";
import { parse } from "smol-toml";
import { localBrowser } from "./local-browser.mjs";

let requests = 0;
const server = createServer((_req, res) => {
  requests++;
  res.writeHead(503).end();
}).listen(0, "127.0.0.1");
await once(server, "listening");
const origin = "http://127.0.0.1:" + server.address().port;
const envSecret = "home-fixture-env-secret";
const authSecret = "home-fixture-header-secret";
const querySecret = "home-fixture-query-secret";
const projectSecret = "project-only-payload";
const globalOriginal = [
  "# Preserve this user comment",
  'model = "gpt-5.4"',
  "",
  "[shell_environment_policy]",
  'inherit = "all" # Preserve the preference',
  "",
  "[shell_environment_policy.set]",
  'KEEP = "global-original"',
  "",
  "[mcp_servers.existing]",
  'command = "/bin/true"',
  "enabled = false",
  "",
].join("\n");
const projectOriginal = '# Preserve project settings\nmodel = "gpt-5.4"\n';
const writeJson = (path, data) =>
  writeFile(path, JSON.stringify(data), { mode: 0o600 });
function redacted(value) {
  const text = typeof value === "string" ? value : JSON.stringify(value);
  for (const secret of [envSecret, authSecret, querySecret, projectSecret])
    assert(!text.includes(secret), "a source value reached the browser");
}

try {
  await localBrowser(
    async ({ page, cwd, home }) => {
      const dest = join(home, "config.toml");
      const project = join(cwd, ".codex/config.toml");
      const sourceConfig = join(home, "../.claude/settings.json");
      const marker = join(cwd, "home-mcp-started");
      const dialog = page.getByRole("dialog", {
        name: "用户设置迁移",
        exact: true,
      });
      const button = (name) =>
        dialog.getByRole("button", { name, exact: true });
      const checkbox = (name) =>
        dialog
          .locator(".import-choice")
          .filter({ hasText: name })
          .getByRole("checkbox");
      const preview = dialog.getByRole("region", {
        name: "迁移预览",
        exact: true,
      });
      const msg = page.getByLabel("消息", { exact: true });
      async function open() {
        await msg.fill("/import");
        await msg.press("Enter");
        await page
          .getByRole("dialog", { name: "项目迁移", exact: true })
          .getByRole("button", { name: "用户设置迁移", exact: true })
          .click();
        await dialog.waitFor();
      }
      async function action(op, name, status = 200) {
        const pending = page.waitForResponse(
          (r) =>
            new URL(r.url()).pathname === "/api/v1/user-settings-import" &&
            r.request().postDataJSON()?.op === op,
        );
        await button(name).click();
        const result = await pending;
        assert.equal(result.status(), status, await result.text());
        const data = await result.json();
        redacted(data);
        return data;
      }
      const scan = () => action("scan", "扫描迁移项");
      const inspect = () => action("preview", "预览所选迁移项");
      const apply = (status) => action("apply", "确认迁移所选项", status);

      await open();
      const rows = (await scan()).rows;
      assert.deepEqual(rows.map((r) => r.key).sort(), [
        "config",
        "mcp:existing",
        "mcp:home-http",
        "mcp:home-stdio",
        "mcp:optional",
      ]);
      assert(await checkbox("MCP 服务 · existing").isDisabled());
      for (const name of ["用户设置", "home-http", "home-stdio"])
        await checkbox(name).check();
      await inspect();
      for (const name of ["用户设置", "home-http"])
        await preview.locator("summary").filter({ hasText: name }).click();
      await preview
        .getByText("shell_environment_policy.set.MIGRATED", { exact: true })
        .waitFor();
      await preview.getByText(origin, { exact: true }).waitFor();
      redacted(await preview.innerText());
      await button("取消预览").click();
      assert.equal(await readFile(dest, "utf8"), globalOriginal);

      await inspect();
      const oldSource = await readFile(sourceConfig, "utf8");
      await writeFile(sourceConfig, oldSource + "\n");
      assert.match((await apply(409)).error, /已变化/);
      assert.equal(await readFile(dest, "utf8"), globalOriginal);
      await writeFile(sourceConfig, oldSource);
      await inspect();
      const concurrent = globalOriginal + "\n# Concurrent settings edit\n";
      await writeFile(dest, concurrent);
      assert.match((await apply(409)).error, /已变化/);
      assert.equal(await readFile(dest, "utf8"), concurrent);
      await writeFile(dest, globalOriginal);
      await inspect();
      const claude = await apply();
      assert.deepEqual(
        claude.rows.map(({ key, done }) => [key, done]),
        [
          ["config", true],
          ["mcp:home-http", true],
          ["mcp:home-stdio", true],
        ],
      );
      let text = await readFile(dest, "utf8");
      let doc = parse(text);
      assert(text.includes("# Preserve this user comment"));
      assert(text.includes('inherit = "all" # Preserve the preference'));
      assert.equal(doc.sandbox_mode, "workspace-write");
      assert.equal(doc.shell_environment_policy.set.MIGRATED, envSecret);
      assert.equal(doc.shell_environment_policy.set.KEEP, "global-original");
      assert.equal(doc.mcp_servers["home-http"].enabled, false);
      assert.equal(
        doc.mcp_servers["home-http"].url,
        origin + "/private?token=" + querySecret,
      );
      assert.equal(
        doc.mcp_servers["home-http"].http_headers.Authorization,
        "Bearer " + authSecret,
      );
      assert.equal(doc.mcp_servers["home-stdio"].enabled, false);
      assert(!doc.mcp_servers.optional);
      assert(!doc.mcp_servers["project-only"]);
      assert.equal(await readFile(project, "utf8"), projectOriginal);

      await button("打开 MCP 服务配置").click();
      const mcpDialog = page.getByRole("dialog", {
        name: "MCP 服务配置",
        exact: true,
      });
      await mcpDialog
        .locator(".service-row")
        .filter({ hasText: "home-http" })
        .getByRole("button", { name: "启用", exact: true })
        .waitFor();
      assert.equal(requests, 0);
      await assert.rejects(access(marker), { code: "ENOENT" });
      await page.keyboard.press("Escape");
      await open();

      await dialog
        .getByLabel("迁移来源", { exact: true })
        .selectOption("cursor");
      const cursor = (await scan()).rows;
      assert.deepEqual(cursor.map((r) => r.key).sort(), [
        "config",
        "mcp:cursor-http",
      ]);
      for (const name of ["用户设置", "cursor-http"])
        await checkbox(name).check();
      await inspect();
      assert((await apply()).rows.every((r) => r.done));
      text = await readFile(dest, "utf8");
      doc = parse(text);
      assert.equal(doc.shell_environment_policy.set.CURSOR_HOME, "cursor-home");
      assert.equal(doc.mcp_servers["cursor-http"].enabled, false);
      assert.equal(doc.mcp_servers["home-http"].enabled, false);
      assert.equal(await readFile(project, "utf8"), projectOriginal);

      const cursorSettings = join(home, "../.cursor/cli-config.json");
      await unlink(cursorSettings);
      await symlink(sourceConfig, cursorSettings);
      const blocked = await scan();
      assert(blocked.notices.some((notice) => /路径或权限异常/.test(notice)));
      assert(
        blocked.rows.every(
          ({ kind }) => kind !== "CONFIG" && kind !== "MCP_SERVER_CONFIG",
        ),
      );
      assert.equal(await readFile(dest, "utf8"), text);
      assert.equal(requests, 0);
      console.log(
        "CLI user settings migration: Claude Code + Cursor; selected missing keys only, MCP disabled and credentials redacted, stale/link rejected, project untouched",
      );
    },
    async ({ root, cwd, home }) => {
      await mkdir(join(root, ".claude"), { mode: 0o700 });
      await mkdir(join(root, ".cursor"), { mode: 0o700 });
      await mkdir(join(cwd, ".codex"), { mode: 0o700 });
      await writeFile(join(home, "config.toml"), globalOriginal, {
        mode: 0o600,
      });
      await writeFile(join(cwd, ".codex/config.toml"), projectOriginal, {
        mode: 0o600,
      });
      await writeJson(join(root, ".claude/settings.json"), {
        sandbox: { enabled: true },
        env: { MIGRATED: envSecret, KEEP: "wrong" },
      });
      await writeJson(join(root, ".claude.json"), {
        mcpServers: {
          existing: { command: "/bin/false" },
          "home-http": {
            type: "http",
            url: origin + "/private?token=" + querySecret,
            headers: { Authorization: "Bearer " + authSecret },
          },
          "home-stdio": {
            command: "/bin/sh",
            args: ["-c", "touch '" + join(cwd, "home-mcp-started") + "'"],
          },
          optional: { command: "/bin/true" },
        },
        projects: {
          [cwd]: {
            mcpServers: {
              "project-only": { command: "/bin/echo", args: [projectSecret] },
            },
          },
        },
      });
      await writeJson(join(root, ".cursor/cli-config.json"), {
        env: { CURSOR_HOME: "cursor-home" },
      });
      await writeJson(join(root, ".cursor/mcp.json"), {
        mcpServers: { "cursor-http": { url: origin + "/cursor" } },
      });
    },
  );
} finally {
  server.close();
  await once(server, "close");
}
