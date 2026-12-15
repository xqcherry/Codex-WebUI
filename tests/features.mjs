import assert from "node:assert/strict";
import test from "node:test";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";

const home = await mkdtemp(join(tmpdir(), "webui-feature-config-"));
process.env.CODEX_HOME = home;
test.after(() => rm(home, { recursive: true, force: true }));
const { documentOf } = await import("../apps/bff/config-file.mts");
const { replaceFeatureFlags, experimentalFeatures } =
  await import("../apps/bff/features.mts");

const patch = [
  { name: "prevent_idle_sleep", enabled: true },
  { name: "tui_extensions_statusline", enabled: false },
];
test("update CLI boolean flags without rewriting other config or comments", () => {
  for (const original of [
    '# supported plain table\nmodel="fixture"\n[features]\nprevent_idle_sleep = false # retain flag note\n[extra]\nflag=false',
    '# CRLF and an empty table\r\nmodel="fixture"\r\n[features]',
    '# inline table\nmodel="fixture"\nfeatures = { prevent_idle_sleep = false } # retain flag note',
    '# dotted key\nmodel="fixture"\nfeatures.prevent_idle_sleep = false # retain flag note\n[extra]\nflag=false',
    '# no features\nmodel="fixture"\n[extra]\nflag=false',
  ]) {
    const expected = documentOf(original);
    expected.features = Object.assign(Object.create(null), expected.features, {
      prevent_idle_sleep: true,
      tui_extensions_statusline: false,
    });
    const result = replaceFeatureFlags(original, patch);
    assert.deepEqual(documentOf(result), expected);
    assert(result.includes(original.split("\n")[0]));
    if (original.includes("# retain flag note"))
      assert(result.includes("# retain flag note"));
  }
});
test("never change a matching assignment inside a multiline string", () => {
  const original =
    'instructions = """\nfeatures.prevent_idle_sleep = false\n"""\n[features]\nprevent_idle_sleep = false\n';
  assert.throws(() => replaceFeatureFlags(original, patch), /保留原文件/);
});

test("managed or non-beta flags are rejected and discrepant native readback rolls back", async () => {
  const path = join(home, "config.toml");
  const original = "# retain\n[features]\nprevent_idle_sleep = false\n";
  await writeFile(path, original, { mode: 0o600 });
  const flag = (name, stage) => ({
    name,
    stage,
    displayName: name,
    description: null,
    enabled: false,
    defaultEnabled: false,
  });
  let sawPendingWrite = false;
  const native = {
    state: () => ({ experimentalFeatures: true, generation: 1 }),
    async call(method) {
      if (method === "configRequirements/read")
        return {
          requirements: {
            featureRequirements: { tui_extensions_statusline: false },
          },
        };
      assert.equal(method, "experimentalFeature/list");
      sawPendingWrite ||= (await readFile(path, "utf8")).includes(
        "prevent_idle_sleep = true",
      );
      return {
        data: [
          flag("prevent_idle_sleep", "beta"),
          flag("tui_extensions_statusline", "beta"),
          flag("goals", "stable"),
        ],
        nextCursor: null,
      };
    },
  };
  const view = await experimentalFeatures(native, { op: "read" });
  assert.deepEqual(
    view.features.map((f) => [f.name, f.managed]),
    [
      ["prevent_idle_sleep", false],
      ["tui_extensions_statusline", true],
    ],
  );
  const save = (name) => ({
    op: "save",
    version: view.version,
    edits: [{ name, enabled: true }],
  });
  await assert.rejects(experimentalFeatures(native, save("goals")), /受管理/);
  await assert.rejects(
    experimentalFeatures(native, save("tui_extensions_statusline")),
    /受管理/,
  );
  assert.equal(await readFile(path, "utf8"), original);
  const changes = save("prevent_idle_sleep");
  const preview = await experimentalFeatures(native, changes);
  await assert.rejects(
    experimentalFeatures(native, { ...changes, expected: preview.expected }),
    /已恢复原件/,
  );
  assert(sawPendingWrite);
  assert.equal(await readFile(path, "utf8"), original);
});
