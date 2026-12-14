import test from "node:test";
import assert from "node:assert/strict";
import { parts } from "../apps/bff/files.mts";
import { verifyOrigin } from "../packages/protocol/src/origin.mts";
test("protect credentials and reject escaping paths", () => {
  for (const path of [
    "/root",
    "../files",
    "a/../b",
    "foo/.git/config",
    ".env.local",
    ".codex/auth.json",
    "id_ed25519",
    "secret.pem",
  ])
    assert.throws(() => parts(path));
  assert.deepEqual(parts("src/index.ts"), ["src", "index.ts"]);
});
test("hide unknown origins including fork ancestors", async () => {
  const row = {
    id: "1",
    source: "cli",
    threadSource: "user",
    originator: "codex-tui",
    ephemeral: false,
    parentThreadId: null,
    forkedFromId: null,
  };
  assert.equal(await verifyOrigin("1", async () => row), "terminal");
  assert.equal(
    await verifyOrigin("1", async (id) =>
      id === "1"
        ? { ...row, forkedFromId: "2" }
        : { ...row, id, source: "unknown" },
    ),
    null,
  );
});

import { decodeFiles } from "../apps/bff/inputs.mts";
test("attachment content and names are checked before native input", () => {
  const text = {
    name: "notes.md",
    type: "text/markdown",
    data: Buffer.from("中文").toString("base64"),
  };
  assert.match(decodeFiles([text])[0].text, /中文/);
  assert.throws(() => decodeFiles([{ ...text, type: "image/png" }]));
  assert.throws(() => decodeFiles([{ ...text, name: "auth.json" }]));
  assert.throws(() => decodeFiles([{ ...text, data: "/w==" }]));
});
