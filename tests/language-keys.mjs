import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { english } from "../apps/web/src/english.ts";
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
for (const [key, value] of Object.entries(english)) {
  assert(value.trim() && !/[\u4e00-\u9fff]/.test(value), key);
}
console.log(Object.keys(english).length, "English translations checked");
