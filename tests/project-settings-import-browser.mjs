// Real CLI native import/readback and Chromium in a disposable project.
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { once } from "node:events";
import { access, mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { parse } from "smol-toml";
import { localBrowser } from "./local-browser.mjs";

let connections = 0;
const server = createServer((req, res) => {
  connections++;
  res.writeHead(503).end();
});
server.listen(0, "127.0.0.1");
await once(server, "listening");
const origin = "http://127.0.0.1:" + server.address().port;
const envSecret = "fixture-local-env-value";
const authSecret = "fixture-header-secret";
const urlSecret = "fixture-url-secret";
const stdioSecret = "fixture-args-secret";
const projectOriginal = [
  "# Preserve this comment and every existing byte",
  'model = "gpt-5.4"',
  "",
  "[shell_environment_policy]",
  'inherit = "all" # Preserve this preference',
  "",
  "[shell_environment_policy.set]",
  'KEEP = "project-original"',
  "",
].join("\n");
const pathname = (r, path) => new URL(r.url()).pathname === "/api/v1/" + path;
const imported = (r, op) =>
  pathname(r, "project-import") && r.request().postDataJSON()?.op === op;
function hidden(value) {
  const text = typeof value === "string" ? value : JSON.stringify(value);
  for (const secret of [envSecret, authSecret, urlSecret, stdioSecret])
    assert(!text.includes(secret), "a migration secret reached the browser");
}
try {
  await localBrowser(
    async ({ page, cwd, home }) => {
      const dest = join(cwd, ".codex", "config.toml");
      const marker = join(cwd, "unexpected-mcp-start");
      const user = join(home, "config.toml");
      const userOriginal = await readFile(user, "utf8");
      const dialog = page.getByRole("dialog", {
        name: "项目迁移",
        exact: true,
      });
      const button = (name) =>
        dialog.getByRole("button", { name, exact: true });
      const row = (name) =>
        dialog.locator(".import-choice").filter({ hasText: name });
      const checkbox = (name) => row(name).getByRole("checkbox");
      const preview = dialog.getByRole("region", {
        name: "迁移预览",
        exact: true,
      });
      async function scan() {
        const before = page.waitForResponse((r) => imported(r, "scan"));
        await button("扫描迁移项").click();
        const result = await before;
        assert.equal(result.status(), 200);
        const data = await result.json();
        hidden(data);
        return data;
      }
      async function previewSelected() {
        const before = page.waitForResponse((r) => imported(r, "preview"));
        await button("预览所选迁移项").click();
        const result = await before;
        assert.equal(result.status(), 200, await result.text());
        const data = await result.json();
        hidden(data);
        return data;
      }

      const message = page.getByLabel("消息", { exact: true });
      await message.fill("/import");
      await message.press("Enter");
      await dialog.waitFor();
      const found = await scan();
      assert.equal(found.rows.length, 5);
      assert(await checkbox("inherited-existing").isDisabled());
      for (const label of ["项目设置", "import-http", "import-stdio"])
        await checkbox(label).check();
      const first = await previewSelected();
      assert.equal(first.rows.length, 3);
      await preview.locator("summary").filter({ hasText: "项目设置" }).click();
      await preview
        .locator("summary")
        .filter({ hasText: "import-http" })
        .click();
      await preview
        .getByText("shell_environment_policy.set.NEW_MIGRATION_VALUE", {
          exact: true,
        })
        .waitFor();
      await preview
        .getByText(
          "shell_environment_policy.inherit · shell_environment_policy.set.KEEP",
          { exact: true },
        )
        .waitFor();
      await preview.getByText(origin, { exact: true }).waitFor();
      hidden(await preview.innerText());
      assert.equal(await readFile(dest, "utf8"), projectOriginal);

      await writeFile(
        dest,
        projectOriginal + "\n# Other editor changed this\n",
      );
      let waiting = page.waitForResponse((r) => imported(r, "apply"));
      await button("确认迁移所选项").click();
      assert.equal((await waiting).status(), 409);
      assert.equal(
        await readFile(dest, "utf8"),
        projectOriginal + "\n# Other editor changed this\n",
      );
      await writeFile(dest, projectOriginal);

      await previewSelected();
      waiting = page.waitForResponse((r) => imported(r, "apply"));
      await button("确认迁移所选项").click();
      const applied = await waiting;
      assert.equal(applied.status(), 200, await applied.text());
      const receipt = await applied.json();
      hidden(receipt);
      assert.deepEqual(
        receipt.rows.map((r) => [r.key, r.done]),
        [
          ["config", true],
          ["mcp:import-http", true],
          ["mcp:import-stdio", true],
        ],
      );
      const next = await readFile(dest, "utf8");
      assert(next.includes("# Preserve this comment and every existing byte"));
      assert(next.includes('inherit = "all" # Preserve this preference'));
      const doc = parse(next);
      assert.equal(doc.sandbox_mode, "workspace-write");
      assert.deepEqual(
        { ...doc.shell_environment_policy.set },
        {
          KEEP: "project-original",
          NEW_MIGRATION_VALUE: envSecret,
        },
      );
      assert.equal(doc.shell_environment_policy.inherit, "all");
      assert.equal(doc.model, "gpt-5.4");
      assert.equal(doc.mcp_servers["import-http"].enabled, false);
      assert.equal(
        doc.mcp_servers["import-http"].url,
        origin + "/secret?token=" + urlSecret,
      );
      assert.equal(
        doc.mcp_servers["import-http"].http_headers.Authorization,
        "Bearer " + authSecret,
      );
      assert.equal(doc.mcp_servers["import-stdio"].enabled, false);
      assert(
        doc.mcp_servers["import-stdio"].args.some((x) =>
          x.includes(stdioSecret),
        ),
      );
      assert(!doc.mcp_servers["import-unused"]);
      assert(!doc.mcp_servers["inherited-existing"]);
      assert.equal(await readFile(user, "utf8"), userOriginal);
      assert.equal(connections, 0);
      await assert.rejects(access(marker), { code: "ENOENT" });

      // Disabling is a real CLI config field; the ordinary project MCP UI can
      // explicitly enable a local entry without making an import-time connection.
      await page.keyboard.press("Escape");
      await message.fill("/mcp");
      // Use the existing settings category rather than the read-only slash list.
      await page.keyboard.press("Control+k");
      await page.getByLabel("搜索对话与命令", { exact: true }).fill(">config");
      await page
        .locator(".commands button")
        .filter({ hasText: "设置" })
        .click();
      const settings = page.getByRole("dialog", { name: "设置", exact: true });
      await settings
        .getByRole("button", { name: "技能与扩展", exact: true })
        .click();
      await settings.getByRole("button", { name: /MCP 服务配置/ }).click();
      await page.getByRole("button", { name: "当前项目", exact: true }).click();
      const stdio = page
        .locator(".service-row")
        .filter({ hasText: "import-stdio" });
      await stdio.getByRole("button", { name: "启用", exact: true }).click();
      const confirmation = page.getByRole("button", {
        name: /^确认\s*启用$/,
      });
      await confirmation.click();
      await stdio.getByRole("button", { name: "停用", exact: true }).waitFor();
      assert.equal(
        parse(await readFile(dest, "utf8")).mcp_servers["import-stdio"].enabled,
        true,
      );
      await stdio.getByRole("button", { name: "停用", exact: true }).click();
      await page.getByRole("button", { name: /^确认\s*停用$/ }).click();
      await stdio.getByRole("button", { name: "启用", exact: true }).waitFor();
      assert.equal(
        parse(await readFile(dest, "utf8")).mcp_servers["import-stdio"].enabled,
        false,
      );
      assert.equal(connections, 0);
      await assert.rejects(access(marker), { code: "ENOENT" });
      await page.keyboard.press("Escape");
      await message.fill("/import");
      await message.press("Enter");
      await dialog
        .getByLabel("迁移来源", { exact: true })
        .selectOption("cursor");
      const cursor = await scan();
      assert.deepEqual(cursor.rows.map((row) => row.key).sort(), [
        "config",
        "mcp:cursor-http",
      ]);
      await checkbox("项目设置").check();
      await checkbox("cursor-http").check();
      await previewSelected();
      waiting = page.waitForResponse((r) => imported(r, "apply"));
      await button("确认迁移所选项").click();
      const cursorApplied = await waiting;
      assert.equal(cursorApplied.status(), 200, await cursorApplied.text());
      assert((await cursorApplied.json()).rows.every((row) => row.done));
      const merged = parse(await readFile(dest, "utf8"));
      assert.equal(merged.mcp_servers["cursor-http"].enabled, false);
      assert.equal(merged.mcp_servers["import-http"].enabled, false);
      assert.equal(
        merged.shell_environment_policy.set.CURSOR_MIGRATION,
        "cursor-only",
      );
      assert.equal(
        merged.shell_environment_policy.set.NEW_MIGRATION_VALUE,
        envSecret,
      );
      assert.equal(await readFile(user, "utf8"), userOriginal);
      assert.equal(connections, 0);
      console.log(
        "CLI /import config and MCP: Claude Code and Cursor, redacted preview, missing-key merge, stale rejection, native readback and independent stdio toggle OK",
      );
    },
    async ({ cwd, home }) => {
      await mkdir(join(cwd, ".codex"), { recursive: true });
      await mkdir(join(cwd, ".claude"), { recursive: true });
      await mkdir(join(cwd, ".cursor"), { recursive: true });
      await writeFile(join(cwd, ".codex/config.toml"), projectOriginal, {
        mode: 0o600,
      });
      await writeFile(
        join(home, "config.toml"),
        [
          "# user config untouched",
          `[projects.${JSON.stringify(cwd)}]`,
          'trust_level = "trusted"',
          "",
          "[mcp_servers.inherited-existing]",
          `url = "${origin}/old"`,
          "enabled = false",
          "",
        ].join("\n"),
        { mode: 0o600 },
      );
      await writeFile(
        join(cwd, ".claude/settings.json"),
        JSON.stringify({
          sandbox: { enabled: true },
          env: { KEEP: "source-ignored", NEW_MIGRATION_VALUE: "source-base" },
        }),
      );
      await writeFile(
        join(cwd, ".claude/settings.local.json"),
        JSON.stringify({
          env: { NEW_MIGRATION_VALUE: envSecret },
        }),
      );
      await writeFile(
        join(cwd, ".mcp.json"),
        JSON.stringify({
          mcpServers: {
            "import-http": {
              type: "http",
              url: origin + "/secret?token=" + urlSecret,
              headers: { Authorization: "Bearer " + authSecret },
            },
            "import-stdio": {
              command: "/bin/sh",
              args: [
                "-c",
                `printf '%s' '${stdioSecret}' > '${join(cwd, "unexpected-mcp-start")}'`,
              ],
              env: { SECRET_ENV: envSecret },
            },
            "import-unused": { type: "http", url: origin + "/unused" },
            "inherited-existing": { type: "http", url: origin + "/tempting" },
          },
        }),
      );
      await writeFile(
        join(cwd, ".cursor/cli.json"),
        JSON.stringify({ env: { CURSOR_MIGRATION: "cursor-only" } }),
      );
      await writeFile(
        join(cwd, ".cursor/mcp.json"),
        JSON.stringify({
          mcpServers: { "cursor-http": { url: origin + "/cursor" } },
        }),
      );
    },
  );
} finally {
  server.closeAllConnections();
  server.close();
}
