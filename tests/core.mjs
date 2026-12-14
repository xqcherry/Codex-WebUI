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

import { reviewable, decision, publicItem } from "../apps/bff/review.mts";
test("only show public reasoning summaries and grant declared turn scopes", () => {
  const p = {
    itemId: "item",
    permissions: {
      network: null,
      fileSystem: { write: ["/project/file"], read: null },
    },
  };
  assert.deepEqual(decision("permissions", p, true), {
    permissions: { fileSystem: p.permissions.fileSystem },
    scope: "turn",
  });
  assert.deepEqual(decision("permissions", p, false), {
    permissions: {},
    scope: "turn",
  });
  assert.equal(
    reviewable("permissions", { ...p, environmentId: "remote" }),
    false,
  );
  assert.equal(
    reviewable("permissions", { ...p, permissions: { unexpected: true } }),
    false,
  );
  assert.equal(
    reviewable("file", {
      itemId: "i",
      grantRoot: "/project",
      changes: [{ kind: { type: "add" }, path: "x" }],
    }),
    false,
  );
  assert.equal(
    publicItem({ type: "reasoning", content: ["private"] }).content,
    undefined,
  );
});
test("question answers cannot grant permissions", () => {
  const p = {
    itemId: "item",
    questions: [
      {
        id: "q",
        question: "Pick one",
        isOther: false,
        options: [{ label: "a" }],
      },
    ],
  };
  assert.throws(() => decision("input", p, true, { q: "b" }));
  assert.deepEqual(decision("input", p, true, { q: "a" }), {
    answers: { q: { answers: ["a"] } },
  });
});
