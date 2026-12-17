import test from "node:test";
import assert from "node:assert/strict";
import { parts } from "../apps/bff/files.mts";
import { verifyOrigin, WEB_ORIGIN } from "../packages/protocol/src/origin.mts";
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
  const imported = {
    ...row,
    source: "vscode",
    originator: WEB_ORIGIN,
    threadSource: null,
  };
  assert.equal(await verifyOrigin("1", async () => imported), null);
  assert.equal(
    await verifyOrigin(
      "1",
      async () => imported,
      async () => false,
    ),
    null,
  );
  assert.equal(
    await verifyOrigin(
      "1",
      async () => imported,
      async (id) => id === "1",
    ),
    "web",
  );
  assert.equal(
    await verifyOrigin(
      "1",
      async () => ({ ...imported, originator: "unrelated" }),
      async () => true,
    ),
    null,
  );
  assert.equal(
    await verifyOrigin(
      "1",
      async () => ({ ...imported, forkedFromId: "2" }),
      async () => true,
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

import {
  approvalName,
  reviewable,
  decision,
  publicItem,
} from "../apps/bff/review.mts";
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

import {
  codexLauncher,
  conversationCapabilities,
  parseVersion,
  probe,
  SetupProblem,
} from "../apps/bff/compat.mts";
import { mkdir, mkdtemp, writeFile, symlink, rm, readdir } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

test("Codex launcher honors explicit path and follows a stable PATH entry", async (t) => {
  const dir = await mkdtemp(join(tmpdir(), "webui-launcher-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const launcher = join(dir, "codex");
  await symlink(process.execPath, launcher);
  const PATH = ".:/nonexistent:" + dir;
  assert.equal(await codexLauncher({ PATH }), launcher);
  assert.equal(
    await codexLauncher({ PATH, CODEX_BIN: process.execPath }),
    process.execPath,
  );
  for (const CODEX_BIN of ["", "./codex", "/nonexistent/codex", dir])
    await assert.rejects(codexLauncher({ PATH, CODEX_BIN }), SetupProblem);
});
test("version is detected, not pinned; malformed identity fails closed", () => {
  for (const v of ["1.2.3", "0.409.1-alpha.2", "2.1.0+build.8"])
    assert.equal(parseVersion("codex-cli " + v + "\n"), v);
  for (const bad of [
    "",
    "codex-cli unknown",
    "other 1.2.3",
    "codex-cli 1.2.3\nnoise",
  ])
    assert.throws(() => parseVersion(bad), SetupProblem);
});
test("valid version without app-server protocol is diagnostic only", async (t) => {
  const dir = await mkdtemp(join(tmpdir(), "webui-compat-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const file = join(dir, "codex");
  await writeFile(
    file,
    '#!/bin/sh\ncase "$1" in\n--version) echo "codex-cli 7.8.9";;\napp-server) echo "{\\"oneOf\\":[]}" > "$4/ClientRequest.json";;\n*) exit 1;;\nesac\n',
    { mode: 0o700 },
  );
  await assert.rejects(
    probe(file, { ...process.env, CODEX_HOME: dir }),
    /7\.8\.9.*缺少协议方法 initialize/,
  );
  assert.deepEqual(await readdir(dir), ["codex"]);
});

test("unknown approval policies do not default to granular", () => {
  const granular = {
    mcp_elicitations: true,
    rules: true,
    sandbox_approval: true,
  };
  assert.equal(approvalName({ granular }), "granular");
  for (const policy of ["on-request", "untrusted", "never"])
    assert.equal(approvalName(policy), policy);
  for (const value of [
    null,
    undefined,
    "future",
    "granular",
    {},
    { granular: {} },
    { granular: { ...granular, unknown: true } },
    { granular: { ...granular, rules: 1 } },
  ])
    assert.equal(approvalName(value), null);
});

test("conversation capabilities follow independent RPC contracts", async (t) => {
  const dir = await mkdtemp(join(tmpdir(), "webui-conversation-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  await mkdir(join(dir, "v2"));
  const names = new Set();
  async function schema(type, fields, required = []) {
    const properties = Object.fromEntries(fields.map((key) => [key, {}]));
    await writeFile(join(dir, "v2", type + ".json"), JSON.stringify({ properties, required }));
  }
  async function rpc(method, type, params, response) {
    names.add(method);
    await schema(type + "Params", params);
    await schema(type + "Response", response);
  }
  await rpc("collaborationMode/list", "CollaborationModeList", [], ["data"]);
  await rpc("turn/start", "TurnStart", ["threadId", "input", "collaborationMode"], ["turn"]);
  await rpc("thread/prepareApprovedPlan", "ThreadPrepareApprovedPlan", ["threadId", "markdown"], ["prompt"]);
  await rpc("thread/queue/list", "ThreadQueueList", ["threadId", "limit"], ["data", "nextCursor"]);
  await rpc("thread/queue/add", "ThreadQueueAdd", ["threadId", "clientUserMessageId", "input"], []);
  for (const op of ["Delete", "Start"])
    await rpc("thread/queue/" + op.toLowerCase(), "ThreadQueue" + op,
      ["threadId", "queuedSubmissionId"], [op === "Delete" ? "deleted" : "turn"]);

  const check = () => conversationCapabilities(dir, names);
  const all = { collaborationModes: true, planApproval: true, nativeQueue: true };
  assert.deepEqual(await check(), all);
  names.delete("thread/queue/start");
  assert.deepEqual(await check(), { ...all, nativeQueue: false });
  names.add("thread/queue/start");
  await schema("ThreadPrepareApprovedPlanResponse", []);
  assert.deepEqual(await check(), { ...all, planApproval: false });
  await schema("TurnStartParams", ["threadId", "input"]);
  assert.equal((await check()).collaborationModes, false);
  await schema("TurnStartParams", ["threadId", "input", "collaborationMode", "newKey"], ["newKey"]);
  assert.equal((await check()).collaborationModes, false);
});
