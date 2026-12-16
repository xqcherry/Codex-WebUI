import assert from "node:assert/strict";
import { test } from "node:test";
import { parse } from "smol-toml";
import {
  pluginEnabled,
  projectPluginText,
} from "../apps/bff/project-plugin-config.mts";

const id = "trial@repo";
test("project plugin config preserves sibling settings and restores inheritance", () => {
  const original = '# start\n[plugins."other@repo"]\nenabled = false\n';
  const enabled = projectPluginText(original, id, true);
  assert.equal(pluginEnabled(parse(enabled), id), true);
  const disabled = projectPluginText(
    enabled.replace("enabled = true", "enabled = true # note"),
    id,
    false,
  );
  const cleared = projectPluginText(disabled, id, null);
  const parsed = parse(cleared);
  assert.equal(pluginEnabled(parsed, id), null);
  assert(
    !Object.hasOwn(parsed.plugins, id),
    "empty plugin table may implicitly enable",
  );
  assert.equal(pluginEnabled(parsed, "other@repo"), false);
  assert(cleared.includes("# start") && cleared.includes("# note"));
});
test("project plugin config retains other fields in the same plugin table", () => {
  const original =
    '[plugins."trial@repo"]\nenabled = false\n[plugins."trial@repo".mcp_servers.x]\nenabled = false\n';
  const cleared = parse(projectPluginText(original, id, null));
  assert.equal(pluginEnabled(cleared, id), null);
  assert.equal(cleared.plugins[id].mcp_servers.x.enabled, false);
});
test("reject inline and look-alike assignments when they cannot be edited losslessly", () => {
  assert.throws(() =>
    projectPluginText(
      'plugins = { "trial@repo" = { enabled = false } }\n',
      id,
      true,
    ),
  );
  assert.throws(() =>
    projectPluginText(
      'value = """\n[plugins."trial@repo"]\nenabled = false\n"""\n',
      id,
      true,
    ),
  );
  assert.throws(() => projectPluginText("", "arbitrary.path", true));
});
