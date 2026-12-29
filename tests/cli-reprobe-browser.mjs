// Only switch this test's private launcher. Optionally start with another
// installed build via TEST_PREVIOUS_CODEX_BIN. No installer or login needed.
import assert from "node:assert/strict";
import { mkdtemp, readFile, realpath, rename, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { codexLauncher } from "../apps/bff/compat.mts";
import { localBrowser } from "./local-browser.mjs";

const original = process.env.CODEX_BIN;
const current = await realpath(await codexLauncher());
const previous = await realpath(process.env.TEST_PREVIOUS_CODEX_BIN || current);
const dir = await mkdtemp(join(tmpdir(), "webui-reprobe-"));
const launcher = join(dir, "codex");
const quote = (s) => "'" + s.replaceAll("'", "'\\''") + "'";
const flags = [
  "permissionProfiles",
  "permissionDefaults",
  "memories",
  "pluginCatalog",
  "marketplaceSources",
  "windowTitle",
  "statusLine",
  "syntaxTheme",
  "sessionPicker",
  "reasoningSummary",
];
const initial = `default_permissions = ":workspace"
[permissions.fixture]
extends = ":read-only"
description = "Probe profile"
`;
try {
  await symlink(previous, launcher);
  process.env.CODEX_BIN = launcher;
  const opaque = join(dir, "nightly");
  await writeFile(
    opaque,
    `#!/bin/sh
if [ "$1" = --version ]; then echo 'codex-cli nightly'; exit; fi
exec ${quote(current)} "$@"
`,
    { mode: 0o700 },
  );
  // Change only the advertised schema; stdio still uses the real CLI.
  async function variant(name, file, change) {
    const path = join(dir, name);
    await writeFile(
      path,
      `#!/bin/sh
set -eu
exe=${quote(current)}
if [ "$1" = app-server ] && [ "$2" = generate-json-schema ]; then
  "$exe" "$@"
  for out do :; done
  python3 -I - "$out/${file}.json" <<'PY'
import json, sys
from pathlib import Path
p = Path(sys.argv[1])
doc = json.loads(p.read_text())
${change}
p.write_text(json.dumps(doc))
PY
  exit
fi
exec "$exe" "$@"
`,
      { mode: 0o700 },
    );
    return path;
  }
  const partial = await variant(
    "no-install",
    "ClientRequest",
    'doc["oneOf"] = [v for v in doc["oneOf"] if "plugin/install" not in v["properties"]["method"]["enum"]]',
  );
  const drift = await variant(
    "config-drift",
    "v2/ConfigReadResponse",
    `
fields = doc["definitions"]["Config"]["properties"]
fields["tui"] = {"type": "object", "properties": {"session_picker_view": {"type": "boolean"}}}
fields["approvals_reviewer"] = {"type": "integer"}`,
  );
  await localBrowser(
    async ({ page, l, click, home }) => {
      const button = (name) => page.getByRole("button", { name, exact: true });
      const open = () => page.getByRole("button", { name: /设置/ }).first().click();
      const profiles = page.waitForResponse(
        (r) => r.url().endsWith("/permission-profiles") && r.ok(),
      );
      await button("权限").click();
      const group = page.getByRole("group", { name: "沙箱权限" });
      await group.getByRole("button", { name: "fixture" }).waitFor();
      assert.deepEqual(
        await group
          .getByRole("button")
          .evaluateAll((buttons) =>
            buttons.filter((b) => !b.disabled).map((b) => b.getAttribute("aria-label")),
          ),
        ["沿用 CLI", "仅限只读", "请求审批", "自动判断审批", "fixture", "完全访问"],
      );
      const headers = Object.fromEntries(
        Object.entries(await (await profiles).request().allHeaders()).filter(([k]) =>
          k.startsWith("x-"),
        ),
      );
      const restricted = await (await profiles).json();
      restricted.choices.auto = false;
      restricted.profiles.find((p) => p.id === "fixture").allowed = false;
      await page.keyboard.press("Escape");
      // Simulate an intermittent API failure and a restricted project in
      // the UI. The independent route tests check enforcement in the BFF.
      const path = "**/api/v1/permission-profiles";
      let attempts = 0;
      await page.route(path, async (route) => {
        if (++attempts === 1)
          return route.fulfill({
            status: 503,
            json: { error: "permissionProfile/list failed" },
          });
        await route.fulfill({ json: restricted });
      });
      // Expire the successful read; a warm reopen should not hit the route.
      await button("权限").evaluate((button) => button.click());
      await group.getByRole("button", { name: "fixture" }).waitFor();
      assert.equal(attempts, 0);
      await page.keyboard.press("Escape");
      await page.evaluate(() => {
        const now = Date.now;
        Date.now = () => now() + 31_000;
        window.restoreTime = () => { Date.now = now; };
      });
      await button("权限").evaluate((button) => button.click());
      await page.locator('[data-issue="connection.unavailable"]').waitFor();
      assert.equal(
        await page
          .getByText("permissionProfile/list failed", { exact: false })
          .count(),
        0,
      );
      assert.ok(await button("请求审批").isDisabled());
      assert.equal(await button("重试").count(), 0);
      await page.waitForFunction(() => document.querySelector('[aria-label="请求审批"]:not(:disabled)'));
      await group.getByRole("button", { name: "fixture" }).waitFor();
      for (const name of ["fixture", "自动判断审批"])
        assert.ok(await group.getByRole("button", { name, exact: true }).isDisabled());
      assert.ok(await button("请求审批").isEnabled());
      assert.equal(attempts, 2);
      await page.keyboard.press("Escape");
      await page.unroute(path);
      await page.evaluate(() => window.restoreTime());
      console.log(
        "Simulated failure: retry succeeds; policy-blocked choices stay visible but disabled",
      );
      const call = (path, body = {}) =>
        page.evaluate(
          async ({ path, body, headers }) => {
            const r = await fetch("/api/v1/" + path, {
              method: "POST",
              headers: { ...headers, "Content-Type": "application/json" },
              body: JSON.stringify(body),
            });
            return { status: r.status, body: await r.json() };
          },
          { path, body, headers },
        );
      const status = async () => (await call("status")).body;
      const before = await status();
      for (const key of flags) assert.equal(before[key], true, key);
      const layout = (await call("session-picker", { op: "read" })).body;
      assert.equal(typeof layout.version, "string", JSON.stringify(layout));
      const draft = page.getByLabel("消息", { exact: true });
      await draft.fill("keep this unsent draft");
      async function reload(target, generation) {
        await symlink(target, launcher + ".next");
        await rename(launcher + ".next", launcher);
        await open();
        await button("关于与更新").click();
        await button("CLI 版本与更新").click();
        await button("检查已安装版本").click();
        await button("确认重载 CLI").click();
        await l(".defaultsPanel")
          .getByText(new RegExp("已重连 CLI .*进程代次 " + generation))
          .waitFor({ timeout: 26000 });
        await click("关闭");
        // The CLI can be ready before the event stream finishes its 30s backoff.
        await page.getByText("正在重连 · 暂停发送", { exact: true })
          .waitFor({ state: "hidden", timeout: 35000 });
        const state = await status();
        assert.equal(state.generation, generation);
        assert.equal(await draft.inputValue(), "keep this unsent draft");
        assert.equal(await readFile(join(home, "config.toml"), "utf8"), initial);
        return state;
      }
      const next = await reload(current, 2);
      for (const key of flags) assert.equal(next[key], before[key], key);
      const stale = await call("session-picker", {
        op: "save",
        layout: "comfortable",
        version: layout.version,
      });
      assert.equal(stale.status, 409);
      assert.match(stale.body.error, /已变化/);
      console.log(
        "CLI",
        before.version,
        "→",
        next.version,
        ": 5 base options + fixture, all flags, draft and stale-write protection OK",
      );

      const changed = await reload(partial, 3);
      assert.equal(changed.version, next.version);
      for (const key of flags) assert.equal(changed[key], key !== "pluginCatalog", key);
      assert.equal(changed.capabilityIssues.pluginCatalog.detail, "plugin/install");
      const denied = await call("plugin-catalog", { op: "list" });
      assert.equal(denied.status, 422);
      assert.equal(denied.body.issue.code, "runtime.capability");
      assert.equal((await call("marketplace-sources", { op: "read" })).status, 200);
      await open();
      await button("技能与扩展").click();
      await button("管理市场来源").waitFor();
      assert.equal(await button("插件市场").count(), 0);
      await button("管理市场来源").click();
      await l(".marketplace-sources").getByText("返回设置").click();
      await button("本机诊断").click();
      await l(".settings-diagnostics summary").click();
      await l(".settings-diagnostics")
        .getByText(/plugin\/install/)
        .waitFor();
      await click("关闭");
      const changedTypes = await reload(drift, 4);
      assert.equal(changedTypes.version, next.version);
      for (const key of flags)
        assert.equal(
          changedTypes[key],
          !["sessionPicker", "permissionDefaults"].includes(key),
          key,
        );
      assert.equal(changedTypes.capabilityIssues.sessionPicker.kind, "incompatible");
      const blocked = await call("session-picker", { op: "read" });
      assert.equal(blocked.status, 502);
      assert.equal(blocked.body.issue.code, "runtime.protocol");
      assert.ok(blocked.body.issue.diagnosticId);
      assert.equal((await call("reasoning-summary", { op: "read" })).status, 200);
      await open();
      await button("外观与交互").click();
      assert.equal(await button("会话列表布局").count(), 0);
      await button("账号与模型").click();
      await button("推理摘要设置").waitFor();
      await button("默认模型与权限").click();
      await button("默认 模型").waitFor();
      assert.equal(await button("默认 权限配置").count(), 0);
      await click("关闭");
      console.log(
        "Changed configuration types only disable picker and permission defaults, not summaries, model or sandbox",
      );

      const unknown = await reload(opaque, 5);
      assert.match(unknown.compatibility, /版本未知/);
      for (const key of flags) assert.equal(unknown[key], true, key);
      const restored = await reload(current, 6);
      assert.equal(restored.pluginCatalog, true);
      assert.equal(restored.capabilityIssues.pluginCatalog, undefined);
      await open();
      await button("技能与扩展").click();
      await button("插件市场").waitFor();
      console.log(
        "Same CLI: removed plugin/install isolated to catalog; diagnostics, independent sources, opaque label and recovery OK",
      );
    },
    ({ home }) => writeFile(join(home, "config.toml"), initial, { mode: 0o600 }),
  );
} finally {
  if (original === undefined) delete process.env.CODEX_BIN;
  else process.env.CODEX_BIN = original;
  await rm(dir, { recursive: true, force: true });
}
