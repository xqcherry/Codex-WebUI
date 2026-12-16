import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { english } from "../apps/web/src/english.ts";
// A reusable user prompt is content, not interface copy.
const reviewPrompt =
  "请审查当前代码变更，按严重程度列出具体问题、影响和对应文件位置，并指出缺失的测试。";
const src = new URL("../apps/web/src/", import.meta.url);
for (const file of readdirSync(src).filter((name) => name.endsWith(".tsx"))) {
  const source = readFileSync(new URL(file, src), "utf8");
  for (const [, id] of source.matchAll(/\btr\(\s*"([^"\\]+)"/gu)) {
    assert.ok(
      english[id.trim()]?.trim(),
      file + ": missing translation for " + id,
    );
  }
}
for (const dir of [src, new URL("../apps/bff/", import.meta.url)]) {
  for (const file of readdirSync(dir).filter((name) =>
    /\.(?:tsx?|mts)$/.test(name),
  )) {
    const source = readFileSync(new URL(file, dir), "utf8").replaceAll(
      reviewPrompt,
      "",
    );
    assert.doesNotMatch(
      source,
      /。(?=["'\x60])/,
      file + ": trailing full stop in UI copy",
    );
  }
}
for (const [key, value] of Object.entries(english)) {
  if (key !== reviewPrompt) {
    assert(
      !key.endsWith("。") && !/(?<!\.)\.$/.test(value),
      key + ": trailing full stop",
    );
  }
  assert(value.trim() && !/[\u4e00-\u9fff]/.test(value), key);
}
console.log(Object.keys(english).length, "English translations checked");
