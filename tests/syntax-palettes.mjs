import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { highlight } from "../apps/web/src/highlight.ts";

const palettes = JSON.parse(
  await readFile(
    new URL(
      "../packages/protocol/generated/codex-syntax-themes.json",
      import.meta.url,
    ),
  ),
);
assert.equal(Object.keys(palettes).length, 38);
for (const [name, palette] of Object.entries(palettes)) {
  const result = await highlight("const name = 'native';", "typescript", {
    name,
    fingerprint: name,
    palette,
  });
  assert.equal(
    result[0].map((t) => t.content).join(""),
    "const name = 'native';",
    name,
  );
  assert(result[0].length > 1, name);
}
console.log("All 38 CLI syntax palettes load and tokenize TypeScript");
