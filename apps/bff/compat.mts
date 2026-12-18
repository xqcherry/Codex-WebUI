import { execFile } from "node:child_process";
import { constants } from "node:fs";
import { access, mkdtemp, readFile, rm, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import { isAbsolute, join } from "node:path";
import { promisify } from "node:util";

export class SetupProblem extends Error {}
const run = promisify(execFile);

// Return the launcher, not a versioned symlink target. The installer updates this link.
export async function codexLauncher(env: NodeJS.ProcessEnv = process.env) {
  if (env.CODEX_BIN !== undefined && !isAbsolute(env.CODEX_BIN))
    throw new SetupProblem("CODEX_BIN 必须为绝对路径");
  const candidates = env.CODEX_BIN
    ? [env.CODEX_BIN]
    : (env.PATH ?? "")
        .split(":")
        .filter(isAbsolute)
        .map((d) => join(d, "codex"));
  for (const p of candidates) {
    try {
      await access(p, constants.X_OK);
      if ((await stat(p)).isFile()) return p;
    } catch {}
  }
  throw new SetupProblem(
    env.CODEX_BIN
      ? "CODEX_BIN 指定的程序不可执行"
      : "PATH 中找不到可执行的 Codex CLI",
  );
}

export function parseVersion(output: string) {
  const version =
    /^codex-cli (\d+\.\d+\.\d+(?:-[0-9a-zA-Z.-]+)?(?:\+[0-9a-zA-Z.-]+)?)$/.exec(
      output.trim(),
    )?.[1];
  if (!version || version.length > 80)
    throw new SetupProblem("Codex CLI --version 返回格式无法识别");
  return version;
}

// Inspect only the default (non-experimental) protocol. New methods confer no rights.
const required = {
  ClientRequest: [
    "initialize",
    "thread/loaded/list",
    "thread/list",
    "thread/read",
    "thread/turns/list",
    "thread/start",
    "thread/resume",
    "thread/fork",
    "thread/unsubscribe",
    "thread/name/set",
    "thread/archive",
    "thread/unarchive",
    "turn/start",
    "turn/steer",
    "turn/interrupt",
    "config/read",
    "account/read",
    "model/list",
  ],
  ServerRequest: [
    "item/commandExecution/requestApproval",
    "item/fileChange/requestApproval",
    "item/permissions/requestApproval",
    "item/tool/requestUserInput",
  ],
  ServerNotification: [
    "turn/started",
    "turn/completed",
    "item/started",
    "item/completed",
    "item/agentMessage/delta",
    "serverRequest/resolved",
  ],
};
const fields: Record<string, string[]> = {
  ThreadListParams: [
    "sourceKinds",
    "modelProviders",
    "currentAccountOnly",
    "archived",
    "sortDirection",
    "sortKey",
    "limit",
    "cursor",
  ],
  ThreadReadParams: ["threadId"],
  ThreadTurnsListParams: [
    "threadId",
    "itemsView",
    "sortDirection",
    "cursor",
    "limit",
  ],
  ThreadStartParams: ["threadSource", "ephemeral", "cwd", "approvalsReviewer"],
  ThreadResumeParams: ["threadId", "cwd", "approvalsReviewer", "excludeTurns"],
  ThreadForkParams: [
    "threadId",
    "threadSource",
    "ephemeral",
    "cwd",
    "approvalsReviewer",
  ],
  TurnStartParams: ["threadId", "input"],
  TurnSteerParams: ["threadId", "input", "expectedTurnId"],
  TurnInterruptParams: ["threadId", "turnId"],
};
for (const name of [
  "ThreadStartResponse",
  "ThreadResumeResponse",
  "ThreadForkResponse",
])
  fields[name] = ["thread", "sandbox", "approvalPolicy", "approvalsReviewer"];

export async function checkSchema(dir: string) {
  const schema = async (name: string) =>
    JSON.parse(await readFile(join(dir, name + ".json"), "utf8"));
  let goals = false,
    experimentalFeatures = false;
  let compact = false,
    review = false,
    mcpInventory = false;
  for (const [name, methods] of Object.entries(required)) {
    const doc = await schema(name);
    const names = new Set<string>();
    for (const variant of doc.oneOf) {
      const method = variant?.properties?.method?.enum;
      if (
        Array.isArray(method) &&
        method.length === 1 &&
        variant.required?.includes("method")
      )
        names.add(method[0]);
    }
    if (name === "ClientRequest")
      goals = ["get", "set", "clear"].every((op) =>
        names.has("thread/goal/" + op),
      );
    if (name === "ClientRequest")
      experimentalFeatures =
        names.has("experimentalFeature/list") &&
        names.has("configRequirements/read");
    if (name === "ClientRequest") review = names.has("review/start");
    if (name === "ClientRequest") compact = names.has("thread/compact/start");
    if (name === "ClientRequest")
      mcpInventory = names.has("mcpServerStatus/list");
    for (const m of methods)
      if (!names.has(m)) throw new SetupProblem("缺少协议方法 " + m);
  }
  for (const [name, keys] of Object.entries(fields)) {
    const doc = await schema("v2/" + name);
    for (const k of keys)
      if (!doc.properties?.[k])
        throw new SetupProblem("缺少协议字段 " + name + "." + k);
  }
  const thread = (await schema("v2/ThreadReadResponse")).definitions?.Thread
    ?.properties;
  for (const k of [
    "id",
    "path",
    "cwd",
    "source",
    "originator",
    "threadSource",
    "ephemeral",
    "parentThreadId",
    "forkedFromId",
  ])
    if (!thread?.[k]) throw new SetupProblem("缺少线程校验字段 " + k);
  const tierFields = [
    "ThreadStartParams",
    "ThreadStartResponse",
    "ThreadResumeParams",
    "ThreadResumeResponse",
    "TurnStartParams",
  ];
  const serviceTiers = (
    await Promise.all(tierFields.map((name) => schema("v2/" + name)))
  ).every((doc) => !!doc.properties?.serviceTier);
  if (mcpInventory) {
    const params = (
      await schema("v2/ListMcpServerStatusParams").catch(() => null)
    )?.properties;
    mcpInventory = ["detail", "threadId", "cursor", "limit"].every(
      (field) => !!params?.[field],
    );
  }
  return {
    compact,
    review,
    goals,
    serviceTiers,
    experimentalFeatures,
    mcpInventory,
  };
}

// Experimental RPCs can evolve independently of the CLI patch version.
export async function conversationCapabilities(dir: string, names: ReadonlySet<string>) {
  async function rpc(method: string, type: string, sent: string[], read: string[]) {
    if (!names.has(method)) return false;
    const load = async (suffix: string) =>
      JSON.parse(await readFile(join(dir, "v2", type + suffix + ".json"), "utf8"));
    try {
      const params = await load("Params");
      const response = await load("Response");
      return (
        sent.every(key => Object.hasOwn(params.properties, key)) &&
        (params.required ?? []).every((key: string) => sent.includes(key)) &&
        read.every(key => Object.hasOwn(response.properties, key))
      );
    } catch {
      return false;
    }
  }
  return {
    collaborationModes:
      await rpc("collaborationMode/list", "CollaborationModeList", [], ["data"]) &&
      await rpc("turn/start", "TurnStart", ["threadId", "input", "collaborationMode"], ["turn"]),
    planApproval: await rpc("thread/prepareApprovedPlan", "ThreadPrepareApprovedPlan",
      ["threadId", "markdown"], ["prompt"]),
    nativeQueue:
      await rpc("thread/queue/list", "ThreadQueueList", ["threadId", "limit"], ["data", "nextCursor"]) &&
      await rpc("thread/queue/add", "ThreadQueueAdd", ["threadId", "clientUserMessageId", "input"], []) &&
      await rpc("thread/queue/delete", "ThreadQueueDelete", ["threadId", "queuedSubmissionId"], ["deleted"]) &&
      await rpc("thread/queue/start", "ThreadQueueStart", ["threadId", "queuedSubmissionId"], ["turn"]),
  };
}

export async function probe(exe: string, env: NodeJS.ProcessEnv) {
  const options = {
    env,
    timeout: 5000,
    killSignal: "SIGKILL" as const,
    maxBuffer: 1024 * 1024,
  };
  const output = await run(exe, ["--version"], options).catch(() => {
    throw new SetupProblem("无法执行 Codex CLI --version，请检查入口和权限");
  });
  const version = parseVersion(output.stdout);
  let dir: string | undefined;
  try {
    dir = await mkdtemp(join(tmpdir(), "codex-webui-schema-"));
    await run(exe, ["app-server", "generate-json-schema", "--out", dir], {
      ...options,
      timeout: 15000,
    });
    const stable = await checkSchema(dir);
    const experimental = await run(
      exe,
      ["app-server", "generate-json-schema", "--experimental", "--out", dir],
      {
        ...options,
        timeout: 15000,
      },
    )
      .then(async () => {
        const schema = JSON.parse(
          await readFile(join(dir!, "ClientRequest.json"), "utf8"),
        );
        const names = new Set<string>(
          schema.oneOf.map((v: any) => v?.properties?.method?.enum?.[0]),
        );
        async function supports(
          method: string,
          type: string,
          ...keys: string[]
        ) {
          if (!names.has(method)) return false;
          try {
            const schema = JSON.parse(
              await readFile(join(dir!, "v2", type + "Params.json"), "utf8"),
            );
            return keys.every((key) => Object.hasOwn(schema.properties, key));
          } catch {
            return false;
          }
        }
        // A similarly named field is not enough: the RPC must accept a
        // keyed application entry without replacing collaboration settings.
        const turn = await readFile(
          join(dir!, "v2", "TurnStartParams.json"),
          "utf8",
        ).then(JSON.parse).catch(() => null);
        const entry = turn?.definitions?.AdditionalContextEntry;
        const kinds = turn?.definitions?.AdditionalContextKind?.enum;
        const chatContext =
          names.has("turn/start") &&
          turn?.properties?.additionalContext?.additionalProperties?.$ref ===
            "#/definitions/AdditionalContextEntry" &&
          entry?.properties?.kind?.$ref === "#/definitions/AdditionalContextKind" &&
          entry.properties.value?.type === "string" &&
          (entry.required ?? []).every((key: string) => ["kind", "value"].includes(key)) &&
          Array.isArray(kinds) && kinds.includes("application");
        // Configuration paths are not described by the RPC schema.
        const verifiedConfig = ["0.177.4", "0.178.0"].includes(version) &&
          names.has("config/read") && await supports("config/batchWrite", "ConfigBatchWrite", "edits", "expectedVersion");
        const pluginCatalog = verifiedConfig &&
          ["list", "read", "installed", "install", "uninstall"].every(op => names.has("plugin/" + op));
        return {
          chatContext,
          permissionProfiles: verifiedConfig &&
            await supports("permissionProfile/list","PermissionProfileList","cwd") &&
            await supports("turn/start","TurnStart","permissions") &&
            await supports("thread/start","ThreadStart","permissions"),
          projectImport: names.has("externalAgentConfig/import/readHistories") &&
            await supports("externalAgentConfig/detect", "ExternalAgentConfigDetect", "cwds", "includeHome") &&
            await supports("externalAgentConfig/import", "ExternalAgentConfigImport", "migrationItems"),
          threadDeletion: await supports("thread/delete", "ThreadDelete", "threadId", "savedSideChatIds"),
          memories: verifiedConfig && names.has("memory/status") && names.has("memory/reset"),
          pluginCatalog,
          marketplaceSources: pluginCatalog && ["add", "upgrade", "remove"].every(op => names.has("marketplace/" + op)),
          windowTitle: verifiedConfig,
          statusLine: verifiedConfig,
          syntaxTheme: verifiedConfig,
          temporarySide:
            names.has("thread/delete") &&
            (await supports("thread/list", "ThreadList", "attachedToThreadId")) &&
            (await supports(
              "thread/fork",
              "ThreadFork",
              "ephemeral",
              "attachToSource",
              "excludeTurns",
              "threadId",
              "sandbox",
              "approvalPolicy",
            )) &&
            (await supports(
              "thread/inject_items",
              "ThreadInjectItems",
              "threadId",
              "items",
            )),
          backgroundTerminals:
            (await supports(
              "thread/backgroundTerminals/list",
              "ThreadBackgroundTerminalsList",
              "threadId",
              "cursor",
              "limit",
            )) &&
            (await supports(
              "thread/backgroundTerminals/terminate",
              "ThreadBackgroundTerminalsTerminate",
              "threadId",
              "processId",
            )) &&
            (await supports(
              "thread/backgroundTerminals/clean",
              "ThreadBackgroundTerminalsClean",
              "threadId",
            )),
          ...await conversationCapabilities(dir!, names),
          subagents:
            (await supports("thread/list", "ThreadList", "parentThreadId")) &&
            (await supports(
              "thread/settings/update",
              "ThreadSettingsUpdate",
              "threadId",
              "approvalPolicy",
              "sandboxPolicy",
            )),
        };
      })
      .catch(() => null);
    return {
      version,
      permissionProfiles: !!experimental?.permissionProfiles,
      projectImport: !!experimental?.projectImport,
      threadDeletion: !!experimental?.threadDeletion,
      memories: !!experimental?.memories,
      pluginCatalog: !!experimental?.pluginCatalog,
      marketplaceSources: !!experimental?.marketplaceSources,
      windowTitle: !!experimental?.windowTitle,
      statusLine: !!experimental?.statusLine,
      syntaxTheme: !!experimental?.syntaxTheme,
      temporarySide: !!experimental?.temporarySide,
      backgroundTerminals: !!experimental && experimental.backgroundTerminals,
      subagents: !!experimental && experimental.subagents,
      chatContext: !!experimental?.chatContext,
      collaborationModes: !!experimental?.collaborationModes,
      nativeQueue: !!experimental?.nativeQueue,
      planApproval: !!experimental?.planApproval,
      ...stable,
    };
  } catch (error) {
    throw new SetupProblem(
      "Codex CLI " +
        version +
        " · app-server " +
        (error instanceof SetupProblem
          ? error.message
          : "稳定协议生成或校验失败"),
    );
  } finally {
    if (dir) await rm(dir, { recursive: true, force: true });
  }
}
