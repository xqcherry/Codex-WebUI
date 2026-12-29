// Synthetic contracts keep this suite usable on CI hosts without Codex.
// Real stdio, TUI and browser tests use their own disposable homes.
import assert from "node:assert/strict";
import { access, glob, mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import ts from "typescript";
import { probe } from "../apps/bff/compat.mts";
import { configCapabilities, managedSetting } from "../apps/bff/config-capabilities.mts";
import { nativeCapabilities } from "../packages/protocol/src/native-capabilities.mts";

const string = { type: "string" },
  bool = { type: "boolean" };
const array = (items) => ({ type: "array", items });
const object = (properties) => ({ type: "object", properties });
const fields = (names) => Object.fromEntries(names.split(" ").map((key) => [key, string]));
const ref = (name) => ({ $ref: "#/definitions/" + name });
const methods = (names) => ({
  oneOf: names.split(" ").map((method) => ({
    required: ["method"],
    properties: { method: { enum: [method] } },
  })),
});

// Minimal independent producer, including the stable bootstrap and the CLI's
// actual exceptions to RPC naming (null params and ConfigWriteResponse).
function schema() {
  const docs = {
    ClientRequest: methods(
      "initialize thread/loaded/list thread/list thread/read thread/turns/list thread/fork thread/unsubscribe thread/name/set thread/archive thread/unarchive turn/steer turn/interrupt account/read model/list",
    ),
    ServerRequest: methods(
      "item/commandExecution/requestApproval item/fileChange/requestApproval item/permissions/requestApproval item/tool/requestUserInput",
    ),
    ServerNotification: methods(
      "turn/started turn/completed item/started item/completed item/agentMessage/delta serverRequest/resolved",
    ),
    ThreadListParams: object(
      fields(
        "sourceKinds modelProviders currentAccountOnly archived sortDirection sortKey limit cursor",
      ),
    ),
    ThreadReadParams: object(fields("threadId")),
    ThreadReadResponse: {
      definitions: {
        Thread: object(
          fields(
            "id path cwd source originator threadSource ephemeral parentThreadId forkedFromId",
          ),
        ),
      },
    },
    ThreadTurnsListParams: object(fields("threadId itemsView sortDirection cursor limit")),
    ThreadForkParams: object(fields("threadId threadSource ephemeral cwd approvalsReviewer")),
    ThreadForkResponse: object(fields("thread sandbox approvalPolicy approvalsReviewer")),
    TurnSteerParams: object(fields("threadId input expectedTurnId")),
    TurnInterruptParams: object(fields("threadId turnId")),
  };
  docs.ClientRequest.definitions = { InitializeCapabilities: object({ experimentalApi: bool }) };
  function rpc(method, name, sent, read, response = name + "Response") {
    const params = name + "Params";
    docs.ClientRequest.oneOf.push({
      required: ["method"],
      properties: { method: { enum: [method] }, params: sent ? ref(params) : { type: "null" } },
    });
    if (sent) docs[params] = object(sent);
    docs[response] = object(read);
  }
  const permissions = fields("permissions approvalPolicy approvalsReviewer");
  for (const [op, name] of [
    ["start", "ThreadStart"],
    ["resume", "ThreadResume"],
  ])
    rpc(
      "thread/" + op,
      name,
      {
        ...permissions,
        ...fields("cwd threadId threadSource sandbox"),
        excludeTurns: bool,
        ephemeral: bool,
      },
      {
        thread: object({ id: string }),
        sandbox: object({ type: string }),
        activePermissionProfile: object({ id: string }),
        approvalPolicy: string,
        approvalsReviewer: string,
      },
    );
  rpc(
    "turn/start",
    "TurnStart",
    { ...permissions, threadId: string, input: array({}) },
    { turn: object({ id: string }) },
  );
  rpc("permissionProfile/list", "PermissionProfileList", fields("cwd cursor"), {
    data: array(object({ id: string, description: string, allowed: bool })),
    nextCursor: string,
  });

  const name = object(fields("file type"));
  rpc(
    "config/read",
    "ConfigRead",
    { cwd: string, includeLayers: bool },
    {
      config: ref("Config"),
      origins: { type: "object", additionalProperties: object({ name }) },
      layers: array(object({ name, version: string, config: true })),
    },
  );
  docs.ConfigReadResponse.definitions = {
    Config: object({ model_reasoning_summary: { anyOf: [ref("Summary"), { type: "null" }] } }),
    Summary: {
      oneOf: [
        { ...string, enum: ["auto", "concise", "detailed"] },
        { ...string, enum: ["none"] },
      ],
    },
  };
  rpc(
    "config/batchWrite",
    "ConfigBatchWrite",
    {
      edits: array(object({ keyPath: string, value: true, mergeStrategy: string })),
      expectedVersion: string,
      filePath: string,
      reloadUserConfig: bool,
    },
    fields("filePath version status"),
    "ConfigWriteResponse",
  );
  rpc("configRequirements/read", "ConfigRequirementsRead", null, {
    requirements: object({
      defaultPermissions: string,
      allowedApprovalsReviewers: array(string),
      allowedSandboxModes: array(string),
      allowedApprovalPolicies: array(string),
      featureRequirements: { type: "object", additionalProperties: bool },
      allowedPermissionProfiles: { type: "object", additionalProperties: bool },
    }),
  });
  rpc(
    "memory/status",
    "MemoryStatus",
    {},
    { v2Ready: bool, v2ConsolidatedThreads: { type: "integer" } },
  );
  rpc("memory/reset", "MemoryReset", null, {});
  rpc("thread/memoryMode/set", "ThreadMemoryModeSet", fields("mode threadId"), {});
  const summary = object({
    ...fields("id name installPolicy authPolicy"),
    installed: bool,
    enabled: bool,
    source: object(fields("type path")),
  });
  const inventory = {
    marketplaces: array(object({ name: string, path: string, plugins: array(summary) })),
  };
  rpc(
    "plugin/list",
    "PluginList",
    { cwds: array(string), marketplaceKinds: array(string) },
    inventory,
  );
  rpc("plugin/installed", "PluginInstalled", { cwds: array(string) }, inventory);
  const selector = fields("marketplacePath pluginName");
  const apps = array(object({ name: string }));
  rpc("plugin/read", "PluginRead", selector, {
    plugin: object({
      ...fields("marketplaceName marketplacePath"),
      summary,
      apps,
      skills: apps,
      mcpServers: array(string),
      hooks: array(object({ eventName: string })),
    }),
  });
  rpc("plugin/install", "PluginInstall", selector, { appsNeedingAuth: apps, authPolicy: string });
  rpc("plugin/uninstall", "PluginUninstall", { pluginId: string }, {});
  const market = { marketplaceName: string };
  rpc(
    "marketplace/add",
    "MarketplaceAdd",
    { source: string, refName: string, sparsePaths: array(string) },
    { ...market, installedRoot: string, alreadyAdded: bool },
  );
  rpc("marketplace/remove", "MarketplaceRemove", market, { ...market, installedRoot: string });
  rpc("marketplace/upgrade", "MarketplaceUpgrade", market, {
    selectedMarketplaces: array(string),
    upgradedRoots: array(string),
    errors: array({}),
  });
  return docs;
}

async function fixture(t) {
  const dir = await mkdtemp(join(tmpdir(), "webui-contract-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  await mkdir(join(dir, "schema/v2"), { recursive: true });
  const exe = join(dir, "codex");
  await writeFile(
    exe,
    `#!/bin/sh
set -eu
if [ "$1" = --version ]; then echo "codex-cli $BUILD"; exit; fi
[ "$1 $2" = "app-server generate-json-schema" ]
if [ "$3" = --experimental ] && [ "$STABLE_ONLY" = yes ]; then exit 1; fi
for out do :; done
mkdir -p "$out"
cp -r "$HOME/schema/." "$out/"
`,
    { mode: 0o700 },
  );
  return async (change, version = "0.179.0", stable = false) => {
    const docs = schema();
    change?.(docs);
    await Promise.all(
      Object.entries(docs).map(([k, doc]) =>
        writeFile(join(dir, "schema", doc.oneOf ? "" : "v2", k + ".json"), JSON.stringify(doc)),
      ),
    );
    return probe(exe, {
      HOME: dir,
      PATH: process.env.PATH,
      BUILD: version,
      STABLE_ONLY: stable ? "yes" : "no",
    });
  };
}

const without =
  (method) =>
  ({ ClientRequest }) => {
    ClientRequest.oneOf = ClientRequest.oneOf.filter((v) => v.properties.method.enum[0] !== method);
  };
const disabled = (result) => nativeCapabilities.filter((key) => !result[key]).sort();

test("identical CLI contracts give identical flags across old, current, future and opaque builds", async (t) => {
  const inspect = await fixture(t);
  const { version, ...baseline } = await inspect();
  assert.equal(baseline.experimentalApi, true);
  assert.equal(baseline.forkAtTurn, false);
  const supported = await inspect(({ ThreadForkParams }) => {
    ThreadForkParams.properties.lastTurnId = string;
  });
  assert.equal(supported.forkAtTurn, true);
  assert.deepEqual(disabled(baseline), []);
  for (const build of ["0.1.0", "0.177.4", "23.405.1-next.9", "nightly"]) {
    const { version: label, ...next } = await inspect(null, build);
    assert.notEqual(label, version);
    assert.deepEqual(next, baseline);
  }
  const stable = await inspect(null, version, true);
  assert.equal(stable.experimentalApi, false);
  assert.deepEqual(disabled(stable), []);
});

test("one missing RPC affects only its actual consumers, not all settings", async (t) => {
  const inspect = await fixture(t);
  for (const [method, affected] of [
    ["plugin/install", ["pluginCatalog"]],
    ["marketplace/remove", ["marketplaceSources"]],
    ["memory/reset", ["memories"]],
    ["thread/memoryMode/set", ["memoryMode"]],
    ["permissionProfile/list", ["permissionProfiles", "permissionDefaults"]],
    ["configRequirements/read", ["permissionPolicy", "permissionDefaults", "memories"]],
    [
      "config/read",
      [
        "configRead",
        "windowTitle",
        "statusLine",
        "syntaxTheme",
        "sessionPicker",
        "reasoningSummary",
        "nativePresets",
        "memories",
        "permissionDefaults",
        "marketplaceSources",
      ],
    ],
    [
      "config/batchWrite",
      [
        "windowTitle",
        "statusLine",
        "syntaxTheme",
        "sessionPicker",
        "reasoningSummary",
        "nativePresets",
        "memories",
        "permissionDefaults",
      ],
    ],
  ]) {
    const flags = await inspect(without(method));
    assert.deepEqual(disabled(flags), affected.sort(), method);
    for (const key of affected)
      assert.deepEqual(flags.capabilityIssues[key], { kind: "missing", detail: method });
  }
});

test("same version: nested types, new required params, enum members and config stamps matter", async (t) => {
  const inspect = await fixture(t);
  // Untyped config keys need an isolated read/write trial, unlike an
  // explicitly incompatible type. Sparse descriptions are not a veto.
  const sparse = await inspect((s) => {
    const fields = s.ConfigReadResponse.definitions.Config.properties;
    fields.model_reasoning_summary = true;
    fields.tui = object({
      terminal_title: { type: "array" },
      status_line: array({}),
      session_picker_view: { description: "Picker layout" },
      theme: {},
    });
  });
  assert.deepEqual(disabled(sparse), []);
  for (const [change, affected, path] of [
    [
      (s) => delete s.ThreadResumeParams.properties.permissions,
      ["permissionProfiles", "permissionDefaults"],
      "permissions",
    ],
    [
      (s) => {
        s.ThreadStartParams.properties.sandbox = bool;
      },
      ["permissionProfiles", "permissionDefaults"],
      "sandbox",
    ],
    [
      (s) => {
        s.TurnStartParams.properties.permissions = bool;
      },
      ["permissionProfiles", "permissionDefaults"],
      "permissions",
    ],
    [
      (s) => {
        s.PermissionProfileListResponse.properties.data.items.properties.allowed = string;
      },
      ["permissionProfiles", "permissionDefaults"],
      "allowed",
    ],
    [
      (s) => {
        s.MemoryStatusResponse.properties.v2Ready = string;
      },
      ["memories"],
      "v2Ready",
    ],
    [
      (s) => {
        s.ClientRequest.definitions.PluginInstallParams = object({
          marketplacePath: string,
          pluginName: bool,
        });
      },
      ["pluginCatalog"],
      "pluginName",
    ],
    [
      (s) => {
        s.PluginInstallParams.required = ["newRequired"];
      },
      ["pluginCatalog"],
      "newRequired",
    ],
    [
      (s) => {
        s.PluginInstallParams.required = {};
      },
      ["pluginCatalog"],
      "required",
    ],
    [
      (s) => {
        s.PluginListParams.properties.marketplaceKinds.items = { ...string, enum: {} };
      },
      ["pluginCatalog", "marketplaceSources"],
      "marketplaceKinds",
    ],
    [
      (s) => {
        s.ClientRequest.oneOf.at(-1).required.push("newEnvelope");
      },
      ["marketplaceSources"],
      "newEnvelope",
    ],
    [
      (s) => {
        s.MarketplaceAddResponse.properties.alreadyAdded = string;
      },
      ["marketplaceSources"],
      "alreadyAdded",
    ],
    [
      (s) => {
        s.ConfigReadResponse.definitions.Summary.oneOf.pop();
      },
      ["reasoningSummary"],
      "model_reasoning_summary",
    ],
    [
      (s) => {
        s.ConfigReadResponse.definitions.Config.properties.tui = object({
          status_line: array(bool),
        });
      },
      ["statusLine"],
      "status_line",
    ],
  ]) {
    const flags = await inspect(change);
    assert.deepEqual(disabled(flags), affected.sort(), path);
    for (const key of affected) {
      assert.equal(flags.capabilityIssues[key].kind, "incompatible");
      assert.ok(flags.capabilityIssues[key].detail.includes(path));
    }
  }
  for (const change of [
    (s) => delete s.ConfigBatchWriteParams.properties.expectedVersion,
    (s) => {
      s.ConfigReadResponse.properties.layers.items.properties.version = bool;
    },
    (s) => {
      s.ConfigWriteResponse.properties.filePath = bool;
    },
    (s) => {
      s.ConfigBatchWriteParams.properties.edits.items.required = ["newEditField"];
    },
    (s) => {
      s.ConfigBatchWriteParams.properties.edits.items.properties.mergeStrategy = {
        ...string,
        enum: ["append"],
      };
    },
  ]) {
    const flags = await inspect(change);
    assert.equal(flags.permissionProfiles, true);
    assert.equal(flags.pluginCatalog, true);
    assert.equal(flags.sessionPicker, false);
    assert.equal(flags.permissionDefaults, false);
    assert.equal(flags.reasoningSummary, false);
  }
});

function snapshot(folder, config = {}, version = "r1") {
  const name = { type: "user", file: join(folder, "config.toml") };
  return { config, origins: {}, layers: [{ name, version, config }] };
}

async function negotiate({ config = {}, ignore, fail, untyped, noConflict, wrongHome } = {}) {
  const live = "/unused/live-home";
  const workers = [],
    closed = [],
    writes = [],
    reads = [];
  const state = await configCapabilities(
    {},
    async (method) => {
      reads.push(method);
      return snapshot(live, config);
    },
    live,
    (dir) => {
      workers.push(dir);
      const values = {};
      let version = 1;
      return {
        send() {},
        async close() {
          closed.push(dir);
        },
        async call(method, p) {
          if (method === "initialize") return { codexHome: wrongHome ? live : dir };
          if (method === "config/read") {
            const response = snapshot(dir, structuredClone(values), String(version));
            response.config = structuredClone(values);
            if (ignore) delete response.config.tui?.[ignore];
            return response;
          }
          writes.push([method, p]);
          const reject = (configError) => {
            throw Object.assign(Error("private data"), { configError });
          };
          if (!noConflict && p.expectedVersion !== String(version)) reject("configVersionConflict");
          if (p.edits.some((e) => e.keyPath === fail)) {
            values.tui = "poisoned";
            throw Error("private data");
          }
          if (p.edits.some((e) => e.keyPath !== untyped && typeof e.value === "number"))
            reject("configValidationError");
          for (const { keyPath, value } of p.edits) {
            const keys = keyPath.split(".");
            const key = keys.pop();
            keys.reduce((obj, k) => (obj[k] ??= {}), values)[key] = value;
          }
          return { status: "ok", filePath: p.filePath, version: String(++version) };
        },
      };
    },
  );
  assert.deepEqual(reads, ["config/read"]);
  assert.ok(workers.length > 0 && !workers.includes(live));
  assert.deepEqual(closed, workers);
  for (const home of workers) await assert.rejects(access(home), { code: "ENOENT" });
  for (const [method, body] of writes) {
    assert.equal(method, "config/batchWrite");
    assert.ok(workers.some((home) => body.filePath === join(home, "config.toml")));
    assert.equal(body.reloadUserConfig, false);
    assert.ok(body.expectedVersion);
  }
  assert.ok(!JSON.stringify(state).includes("private data"));
  if (wrongHome) assert.equal(writes.length, 0);
  return state;
}

test("sparse config requires independent isolated typed readback, conflicts and cleanup", async () => {
  assert.deepEqual(disabled(await negotiate()), []);
  const ignored = await negotiate({ ignore: "session_picker_view" });
  assert.deepEqual(disabled(ignored), ["sessionPicker"]);
  assert.match(ignored.capabilityIssues.sessionPicker.detail, /session_picker_view/);
  const broken = await negotiate({ fail: "tui.theme" });
  assert.deepEqual(disabled(broken), ["syntaxTheme"]);
  assert.equal(broken.capabilityIssues.syntaxTheme.kind, "runtime");
  const loose = await negotiate({ untyped: "tui.status_line_use_colors" });
  assert.deepEqual(disabled(loose), ["statusLine"]);
  assert.match(loose.capabilityIssues.statusLine.detail, /status_line_use_colors/);
  const unguarded = await negotiate({ noConflict: true });
  assert.match(unguarded.capabilityIssues.sessionPicker.detail, /expectedVersion/);
  assert.ok(
    unguarded.permissionProfiles && unguarded.pluginCatalog && unguarded.marketplaceSources,
  );
  const unsafe = await negotiate({ wrongHome: true });
  assert.ok(!unsafe.statusLine && unsafe.permissionProfiles && unsafe.marketplaceSources);
});

test("effective config types and project-managed array items are checked independently", async () => {
  for (const [config, key] of [
    [{ tui: { session_picker_view: "other" } }, "sessionPicker"],
    [{ tui: { status_line_use_colors: 1 } }, "statusLine"],
    [{ tui: { terminal_title: ["ok", false] } }, "windowTitle"],
    [{ model_reasoning_summary: "unknown" }, "reasoningSummary"],
    [{ memories: { use_memories: "yes" } }, "memories"],
    [{ default_permissions: [] }, "permissionDefaults"],
  ]) {
    const flags = await negotiate({ config });
    assert.deepEqual(disabled(flags), [key]);
    assert.equal(flags.capabilityIssues[key].kind, "incompatible");
  }
  const origins = { "tui.status_line.0": { name: { type: "project" } } };
  assert.equal(managedSetting(origins, "tui.status_line", "/config.toml"), true);
  assert.equal(managedSetting(origins, "tui.terminal_title", "/config.toml"), false);
});

test("routes recheck availability, constraints, conflicts and native receipts; failed writes are not retried", async (t) => {
  const home = await mkdtemp(join(tmpdir(), "webui-guard-"));
  const oldHome = process.env.CODEX_HOME;
  process.env.CODEX_HOME = home;
  t.after(async () => {
    if (oldHome === undefined) delete process.env.CODEX_HOME;
    else process.env.CODEX_HOME = oldHome;
    await rm(home, { recursive: true, force: true });
  });
  const { sessionPickerSettings } = await import("../apps/bff/session-picker.mts");
  const { reasoningSummary } = await import("../apps/bff/reasoning-summary.mts");
  const { defaults } = await import("../apps/bff/defaults.mts");
  const { memories } = await import("../apps/bff/memories.mts");
  const { permissionOptions, nativePermission } = await import("../apps/bff/permissions.mts");
  const { Problem } = await import("../apps/bff/native.mts");
  const state = { generation: 1, permissionProfiles: true };
  let reads = 0,
    writes = 0,
    stamp = "r1",
    reject = true,
    malformed = false;
  let badMemory = true,
    badReceipt = false,
    managed = false;
  const policy = { allowedApprovalsReviewers: ["user"], allowedSandboxModes: ["workspace-write"] };
  const cli = {
    state: () => state,
    async call(method, params) {
      if (method === "config/read") {
        reads++;
        const data = snapshot(home, malformed ? { tui: { session_picker_view: 42 } } : {}, stamp);
        if (managed) data.origins.default_permissions = { name: { type: "system" } };
        return data;
      }
      if (method === "configRequirements/read") return { requirements: policy };
      if (method === "memory/status")
        return { v2ConsolidatedThreads: 0, v2Ready: badMemory ? "wrong" : true };
      if (method === "permissionProfile/list")
        return {
          data: [":workspace", ":read-only", "blocked"].map((id) => ({
            id,
            allowed: id !== "blocked",
            description: null,
          })),
          nextCursor: null,
        };
      assert.equal(method, "config/batchWrite");
      assert.equal(params.expectedVersion, stamp);
      writes++;
      if (reject) throw new Problem("runtime.rejected");
      return { status: "ok", version: badReceipt ? 42 : stamp, filePath: params.filePath };
    },
  };
  const read = () => sessionPickerSettings(cli, { op: "read" }, () => {});
  const save = (version) =>
    sessionPickerSettings(cli, { op: "save", layout: "comfortable", version }, () => {});
  await assert.rejects(read(), /缺少所需协议/);
  await assert.rejects(
    reasoningSummary(cli, { op: "read" }, () => {}),
    /缺少所需协议/,
  );
  await assert.rejects(
    defaults(cli, { op: "save", patch: { default_permissions: ":workspace" } }),
    /缺少所需协议/,
  );
  assert.equal(reads, 0);
  assert.equal((await defaults(cli, { op: "read" })).can.named, false);
  state.capabilityIssues = {
    permissionPolicy: { kind: "incompatible", detail: "configRequirements/read · requirements" },
  };
  await assert.rejects(permissionOptions(cli, "/project"), /configRequirements\/read/);
  state.capabilityIssues = {};
  state.permissionPolicy = true;
  const options = await permissionOptions(cli, "/project");
  assert.equal(options.choices.auto, false);
  assert.deepEqual(
    options.profiles.map((p) => p.allowed),
    [true, false, false],
  );
  await assert.rejects(nativePermission(cli.call, "/project", { kind: "auto" }, policy), /不允许/);
  await assert.rejects(
    nativePermission(
      cli.call,
      "/project",
      { kind: "profile", id: "blocked", confirmed: true },
      policy,
    ),
    /不允许/,
  );
  state.permissionDefaults = true;
  const view = await defaults(cli, { op: "read" });
  assert.equal(view.can.named, true);
  assert.deepEqual(view.reviewers, [
    { id: "user", allowed: true },
    { id: "auto_review", allowed: false },
  ]);
  assert.deepEqual(
    view.profiles.map((p) => p.allowed),
    [true, false, false],
  );
  await assert.rejects(
    defaults(cli, {
      op: "save",
      version: view.version,
      patch: { approvals_reviewer: "auto_review" },
    }),
    /策略不允许/,
  );
  managed = true;
  const locked = await defaults(cli, { op: "read" });
  assert.ok(locked.profiles.every((p) => !p.allowed));
  assert.notEqual(locked.version, view.version);
  managed = false;
  state.memories = true;
  const readMemory = () => memories(cli, null, { op: "read" }, null, () => {});
  await assert.rejects(readMemory(), /memory\/status\.v2Ready/);
  badMemory = false;
  assert.equal((await readMemory()).status.v2Ready, true);
  state.sessionPicker = true;
  const initial = await read();
  stamp = "r2";
  await assert.rejects(save(initial.version), /变化/);
  assert.equal(writes, 0);
  const next = await read();
  malformed = true;
  await assert.rejects(save(next.version), /session_picker_view/);
  malformed = false;
  assert.equal(writes, 0);
  await assert.rejects(
    save(next.version),
    (error) => error.issue.code === "runtime.rejected",
  );
  assert.equal(writes, 1);
  reject = false;
  await assert.rejects(save(next.version), /核对/);
  assert.equal(writes, 2);
  badReceipt = true;
  await assert.rejects(save(next.version), /config\/batchWrite\.version/);
  assert.equal(writes, 3);
  state.generation++;
  await assert.rejects(save(next.version), /变化/);
  assert.equal(writes, 3);
});

// Scan syntax, not prose or resource metadata. CLI literals, semver ranges
// and version-dependent branching belong neither in capability negotiation
// nor in the UI. File revision checks and installed-vs-running are distinct.
function versionGates(path, source) {
  const root = ts.createSourceFile(path, source, ts.ScriptTarget.Latest, true);
  const hits = [];
  const cli =
    /(?:\b(?:cliVersion|codexVersion)|\bstatus\.version\b|\bnative\.state\(\)\.version\b)/i;
  function visit(node) {
    if (ts.isStringLiteralLike(node) || node.kind === ts.SyntaxKind.RegularExpressionLiteral) {
      const text = node.text.replaceAll("\\", "");
      const metadata =
        ts.isPropertyAssignment(node.parent) &&
        node.parent.name.getText() === "version" &&
        node.parent.parent.parent?.name?.getText() === "clientInfo";
      if (!metadata && /(?:^|[\s<>!=~^/|,(])v?\d+\.\d+\.\d+(?!\.\d)/.test(text)) hits.push(text);
    }
    if (
      ts.isBinaryExpression(node) &&
      /^(?:===?|!==?|[<>]=?)$/.test(node.operatorToken.getText()) &&
      cli.test(node.getText())
    )
      hits.push(node.getText());
    if (ts.isSwitchStatement(node) && cli.test(node.expression.getText()))
      hits.push(node.getText());
    if (
      ts.isCallExpression(node) &&
      /(?:\.(?:has|includes|startsWith|match|test|split|localeCompare|gt|gte|lt|lte|compare)|satisfies|compareVersions)$/.test(
        node.expression.getText(),
      ) &&
      cli.test(node.getText())
    )
      hits.push(node.getText());
    ts.forEachChild(node, visit);
  }
  visit(root);
  return hits;
}

test("production source cannot reintroduce CLI version lists or fixed-version switches", async () => {
  for (const example of [
    'const ok = ["0.177.4", "0.178.0"].includes(version)',
    "const ok = new Set(allowed).has(status.version)",
    "switch (status.version) {case supported: break;}",
    "if (native.state().version !== known) return",
    "const allowed = semver.gte(codexVersion, minimum)",
    'if (satisfies(cliVersion, ">=2.0.0")) return',
    "const ok = /^0\\.177\\.4$/.test(version)",
  ])
    assert.ok(versionGates("example.ts", example).length, example);
  for (const example of [
    "if (file.version !== expectedVersion) throw changed()",
    'const clientInfo = { name: "webui", version: "1.5.1" }',
    'const source = hash("codex-syntax-adaptive-0.177.4")',
    "const upgraded = plan.installed !== plan.running",
  ])
    assert.deepEqual(versionGates("example.ts", example), [], example);
  for await (const path of glob([
    "apps/bff/**/*.{mts,ts,js,mjs}",
    "apps/web/src/**/*.{ts,tsx,js,jsx,mts,mjs}",
    "packages/protocol/src/**/*.{ts,mts}",
  ]))
    assert.deepEqual(versionGates(path, await readFile(path, "utf8")), [], path);
  const realTui = await readFile("tests/layout-presets-tui.mjs", "utf8");
  assert.deepEqual(versionGates("layout-presets-tui.mjs", realTui), []);
  for (const script of ["schema", "live"]) {
    const source = await readFile("tests/m0/" + script + ".py", "utf8");
    assert.doesNotMatch(source, /protocol-|codex-cli \d+\.\d+\.\d+/);
  }
});
