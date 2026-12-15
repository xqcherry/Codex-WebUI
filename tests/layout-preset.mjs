import assert from "node:assert/strict";
import { test } from "node:test";
import {
  formatStatusLinePreset,
  formatTitlePreset,
} from "../packages/protocol/src/layout-preset.mts";
import {
  defaultTitle,
  titleArguments,
} from "../packages/protocol/src/title-items.mts";
import {
  defaultStatusLine,
  statusArguments,
} from "../packages/protocol/src/status-line-items.mts";

test("layout presets use the native 0.177.4 command shape, including empty layouts", () => {
  assert.equal(
    formatTitlePreset(defaultTitle),
    "/title activity thread-name project-name",
  );
  assert.equal(
    formatStatusLinePreset(defaultStatusLine, true),
    "/statusline model-with-reasoning current-dir thread-name --colors",
  );
  assert.equal(formatTitlePreset([]), "/title --clear");
  assert.equal(
    formatStatusLinePreset([], false),
    "/statusline --clear --no-colors",
  );
  assert.deepEqual(titleArguments(formatTitlePreset([]).slice(7)), []);
  assert.deepEqual(
    statusArguments(formatStatusLinePreset([], false).slice(12)),
    { fields: [], colors: false },
  );
});

test("capture preserves order and canonicalizes aliases for native recall", () => {
  assert.deepEqual(
    titleArguments(formatTitlePreset(["project", "model-name"]).slice(7)),
    ["project-name", "model"],
  );
  assert.deepEqual(
    statusArguments(
      formatStatusLinePreset(["session-id", "project-root"], false).slice(12),
    ),
    {
      fields: ["thread-id", "project-name"],
      colors: false,
    },
  );
});

test("capture does not create lossy or partially known presets", () => {
  for (const fields of [
    undefined,
    ["project", "project-name"],
    ["model", "future-field"],
    ["constructor"],
  ]) {
    assert.equal(formatTitlePreset(fields), undefined);
    assert.equal(formatStatusLinePreset(fields, true), undefined);
  }
});
