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
