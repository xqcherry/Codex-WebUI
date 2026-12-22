import { readFile } from "node:fs/promises";
import { join } from "node:path";
import {
  nativeCapabilities,
  type CapabilityIssue,
  type CapabilityIssues,
  type NativeCapability,
  type NativeCapabilityState,
} from "../../packages/protocol/src/native-capabilities.mts";

export function capabilityState(issues?: CapabilityIssues): NativeCapabilityState {
  const flags = Object.fromEntries(
    nativeCapabilities.map((key) => [key, !!issues && !issues[key]]),
  ) as Record<NativeCapability, boolean>;
  return { ...flags, capabilityIssues: issues ?? {} };
}

type Fields = Record<
  string,
  "string" | "boolean" | "integer" | "object" | "array" | "json" | "configLayer" | readonly string[]
>;
type Issue = CapabilityIssue | undefined;
const incompatible = (detail: string): CapabilityIssue => ({ kind: "incompatible", detail });

// Follow only the local schema paths WebUI consumes. In particular the CLI
// emits nullable refs, oneOf enum groups, and allOf wrappers for named types.
function variants(doc: any, field: any, depth = 0): any[] {
  if (!field || depth > 12) return [];
  if (field !== true && (typeof field !== "object" || Array.isArray(field))) return [];
  if (field.$ref) {
    const ref = /^#\/(definitions|\$defs)\/([^/]+)$/.exec(field.$ref);
    return ref ? variants(doc, doc[ref[1]]?.[ref[2]], depth + 1) : [];
  }
  const choices = field.anyOf ?? field.oneOf ?? field.allOf;
  if (Array.isArray(choices)) return choices.flatMap((v) => variants(doc, v, depth + 1));
  return field.type === "null" ? [] : [field];
}

function matches(nodes: any[], expected: Fields[string]) {
  if (nodes.some((v) => v.enum !== undefined && !Array.isArray(v.enum))) return false;
  const typed = (v: any, type: string) =>
    v.type === type ||
    (Array.isArray(v.type) &&
      v.type.includes(type) &&
      v.type.every((t: string) => t === type || t === "null"));
  if (expected === "json" || expected === "configLayer")
    return nodes.some(
      (v) =>
        v === true ||
        (!v.type && !v.enum && !v.properties) ||
        (expected === "configLayer" && typed(v, "object")),
    );
  if (typeof expected === "string")
    return nodes.length > 0 && nodes.every((v) => typed(v, expected));
  return expected.every((value) =>
    nodes.some(
      (v) =>
        typed(v, "string") &&
        (!v.enum || v.enum.includes(value)) &&
        (v.const === undefined || v.const === value),
    ),
  );
}

function unexpectedRequired(schema: any, sent: string[]) {
  const required = schema.required ?? [];
  if (!Array.isArray(required)) return "required";
  for (const key of required) {
    if (typeof key !== "string" || !/^[\w-]{1,80}$/.test(key)) return "required";
    if (!sent.includes(key)) return key;
  }
}

// A JSON Schema "true", {} or a description without constraints is as
// uninformative as an omitted config field. This exception is only for keys
// that the isolated worker will then verify, never for RPC envelopes.
function unspecified(schema: any) {
  return (
    schema === true ||
    (schema &&
      typeof schema === "object" &&
      !Array.isArray(schema) &&
      Object.keys(schema).every((k) =>
        ["title", "description", "default", "examples", "deprecated"].includes(k),
      ))
  );
}

function checkFields(doc: any, fields: Fields, declaredOnly = false, root = doc) {
  fields: for (const [path, expected] of Object.entries(fields)) {
    let nodes = [root];
    for (const part of path.split(".")) {
      const name = part.replace(/\[\]$/, "");
      const defs = nodes.map((node) =>
        name === "*" ? node.additionalProperties : node.properties?.[name],
      );
      // Most config keys are not in Config.properties. The isolated
      // write/read probe, not an optimistic schema default, decides those.
      if (declaredOnly && defs.every((v) => v === undefined)) {
        if (nodes.some((v) => v.additionalProperties === false)) return path;
        continue fields;
      }
      nodes = defs.flatMap((v) => variants(doc, v));
      if (declaredOnly && nodes.length && nodes.every(unspecified)) continue fields;
      if (part.endsWith("[]")) {
        if (!matches(nodes, "array")) return path;
        if (declaredOnly && nodes.every((v) => v.items === undefined || unspecified(v.items)))
          continue fields;
        nodes = nodes.flatMap((v) => variants(doc, v.items));
      }
      if (!nodes.length) return path;
    }
    if (!matches(nodes, expected)) return path;
  }
}

const reviewers = ["user", "auto_review"];
const permissionParams: Fields = {
  permissions: "string",
  approvalPolicy: ["on-request", "never"],
  approvalsReviewer: reviewers,
};
const threadPermissions: Fields = {
  ...permissionParams,
  cwd: "string",
  sandbox: ["read-only", "workspace-write"],
};
const permissionResult: Fields = {
  "thread.id": "string",
  "activePermissionProfile.id": "string",
  "sandbox.type": ["readOnly", "workspaceWrite", "dangerFullAccess"],
  approvalPolicy: ["on-request", "never"],
  approvalsReviewer: reviewers,
};
const marketList: Fields = {
  "marketplaces[].name": "string",
  "marketplaces[].path": "string",
  "marketplaces[].plugins[].id": "string",
  "marketplaces[].plugins[].installed": "boolean",
};
const pluginFields: Fields = {
  id: "string",
  name: "string",
  installed: "boolean",
  enabled: "boolean",
  installPolicy: ["AVAILABLE"],
  authPolicy: "string",
  "source.type": ["local"],
  "source.path": "string",
};
const under = (prefix: string, fields: Fields): Fields =>
  Object.fromEntries(Object.entries(fields).map(([k, v]) => [prefix + k, v]));

export async function inspectCapabilities(dir: string, requests: any) {
  const methods = new Map<string, any>();
  for (const entry of requests.oneOf ?? []) {
    const method = entry?.properties?.method?.enum;
    if (Array.isArray(method) && method.length === 1) methods.set(method[0], entry);
  }
  const files = new Map<string, Promise<any>>();
  function schema(name: string) {
    if (!files.has(name))
      files.set(
        name,
        readFile(join(dir, "v2", name + ".json"), "utf8")
          .then(JSON.parse)
          .catch(() => null),
      );
    return files.get(name)!;
  }

  // A matching method name does not guarantee that our requests are valid.
  // "always" is the subset sent on *every* call, not all optional fields.
  async function rpc(
    method: string,
    type: string,
    sent: Fields | null,
    read: Fields,
    always: string[] = [],
    response = type + "Response",
  ): Promise<Issue> {
    const entry = methods.get(method);
    if (!entry) return { kind: "missing", detail: method };
    const unknown = unexpectedRequired(entry, ["id", "method", "params"]);
    if (unknown || !entry.required?.includes("method"))
      return incompatible(method + " · " + (unknown ?? "method"));
    const envelope = entry.properties.params;
    if (sent) {
      const name = type + "Params";
      // Some exporters inline the request definition and others also
      // emit a standalone v2 file. If both exist, neither may contradict us.
      const shapes = variants(requests, envelope).map((params) => ({ doc: requests, params }));
      if (envelope?.$ref === "#/definitions/" + name || envelope?.$ref === "#/$defs/" + name) {
        const params = await schema(name);
        if (params) shapes.push({ doc: params, params });
      }
      if (!shapes.length) return incompatible(method + " · " + name);
      for (const { doc, params } of shapes) {
        if (params.type !== "object") return incompatible(method + " · " + name);
        const field = unexpectedRequired(params, always) ?? checkFields(doc, sent, false, params);
        if (field) return incompatible(method + " · " + name + "." + field);
        if (method === "config/batchWrite") {
          for (const list of variants(doc, params.properties.edits)) {
            for (const edit of variants(doc, list.items)) {
              const extra = unexpectedRequired(edit, ["keyPath", "value", "mergeStrategy"]);
              if (extra) return incompatible(method + " · edits[]." + extra);
            }
          }
        }
      }
    } else if (envelope?.type !== "null") {
      return incompatible(method + " · params");
    }
    const result = await schema(response);
    if (result?.type !== "object") return incompatible(method + " · " + response);
    const field = checkFields(result, read);
    if (field) return incompatible(method + " · " + response + "." + field);
    if (!Object.keys(read).length && unexpectedRequired(result, []))
      return incompatible(method + " · " + response);
  }

  const profiles =
    (await rpc(
      "permissionProfile/list",
      "PermissionProfileList",
      { cwd: "string", cursor: "string" },
      {
        "data[].id": "string",
        "data[].allowed": "boolean",
        nextCursor: "string",
      },
    )) ??
    (await rpc(
      "thread/start",
      "ThreadStart",
      { ...threadPermissions, ephemeral: "boolean", threadSource: "string" },
      permissionResult,
      ["cwd", "approvalsReviewer", "ephemeral", "threadSource"],
    )) ??
    (await rpc(
      "thread/resume",
      "ThreadResume",
      { ...threadPermissions, threadId: "string", excludeTurns: "boolean" },
      permissionResult,
      ["threadId", "cwd", "approvalsReviewer", "excludeTurns"],
    )) ??
    (await rpc(
      "turn/start",
      "TurnStart",
      { ...permissionParams, threadId: "string", input: "array" },
      { "turn.id": "string" },
      ["threadId", "input"],
    ));

  const readParams: Fields = { includeLayers: "boolean", cwd: "string" };
  const configRead = await rpc("config/read", "ConfigRead", readParams, { config: "object" }, [
    "includeLayers",
  ]);
  const read =
    configRead ??
    (await rpc(
      "config/read",
      "ConfigRead",
      readParams,
      {
        "origins.*.name.type": "string",
        "layers[].version": "string",
        "layers[].name.type": ["user"],
        "layers[].name.file": "string",
        "layers[].config": "configLayer",
      },
      ["includeLayers"],
    ));
  const write =
    read ??
    (await rpc(
      "config/batchWrite",
      "ConfigBatchWrite",
      {
        "edits[].keyPath": "string",
        "edits[].mergeStrategy": ["replace"],
        "edits[].value": "json",
        expectedVersion: "string",
        filePath: "string",
        reloadUserConfig: "boolean",
      },
      { filePath: "string", version: "string", status: ["ok"] },
      ["edits", "expectedVersion", "filePath", "reloadUserConfig"],
      "ConfigWriteResponse",
    ));
  const config = await schema("ConfigReadResponse");
  function settings(fields: Fields): Issue {
    if (write) return write;
    const field = checkFields(config, under("config.", fields), true);
    if (field) return incompatible("config/read · " + field);
  }
  const permissionPolicy = await rpc("configRequirements/read", "ConfigRequirementsRead", null, {
    "requirements.defaultPermissions": "string",
    "requirements.allowedApprovalsReviewers[]": "string",
    "requirements.allowedApprovalPolicies[]": ["on-request"],
    "requirements.allowedSandboxModes[]": "string",
    "requirements.allowedPermissionProfiles.*": "boolean",
  });
  const permissionDefaults =
    profiles ??
    permissionPolicy ??
    settings({
      default_permissions: "string",
      approvals_reviewer: reviewers,
      sandbox_mode: ["read-only"],
      approval_policy: ["on-request"],
    });
  const memories =
    settings({
      features: "object",
      "features.memories": "boolean",
      memories: "object",
      "memories.generate_memories": "boolean",
      "memories.use_memories": "boolean",
    }) ??
    (await rpc("configRequirements/read", "ConfigRequirementsRead", null, {
      "requirements.featureRequirements.*": "boolean",
    })) ??
    (await rpc(
      "memory/status",
      "MemoryStatus",
      {},
      {
        v2Ready: "boolean",
        v2ConsolidatedThreads: "integer",
      },
    )) ??
    (await rpc("memory/reset", "MemoryReset", null, {}));
  const memoryMode = await rpc(
    "thread/memoryMode/set",
    "ThreadMemoryModeSet",
    { threadId: "string", mode: ["enabled", "disabled"] },
    {},
    ["threadId", "mode"],
  );
  const listParams: Fields = { "cwds[]": "string", "marketplaceKinds[]": ["local"] };
  const listing = await rpc("plugin/list", "PluginList", listParams, marketList, [
    "cwds",
    "marketplaceKinds",
  ]);
  const inventory = { ...marketList, ...under("marketplaces[].plugins[].", pluginFields) };
  const selector: Fields = { marketplacePath: "string", pluginName: "string" };
  const pluginCatalog =
    listing ??
    (await rpc("plugin/list", "PluginList", listParams, inventory, ["cwds", "marketplaceKinds"])) ??
    (await rpc("plugin/installed", "PluginInstalled", { "cwds[]": "string" }, inventory, [
      "cwds",
    ])) ??
    (await rpc(
      "plugin/read",
      "PluginRead",
      selector,
      {
        ...under("plugin.summary.", pluginFields),
        "plugin.marketplaceName": "string",
        "plugin.marketplacePath": "string",
        "plugin.apps[].name": "string",
        "plugin.skills[].name": "string",
        "plugin.mcpServers[]": "string",
        "plugin.hooks[].eventName": "string",
      },
      Object.keys(selector),
    )) ??
    (await rpc(
      "plugin/install",
      "PluginInstall",
      selector,
      {
        "appsNeedingAuth[].name": "string",
        authPolicy: "string",
      },
      Object.keys(selector),
    )) ??
    (await rpc("plugin/uninstall", "PluginUninstall", { pluginId: "string" }, {}, ["pluginId"]));
  const market: Fields = { marketplaceName: "string" };
  const marketplaceSources =
    listing ??
    read ??
    (await rpc(
      "marketplace/add",
      "MarketplaceAdd",
      { source: "string", refName: "string", "sparsePaths[]": "string" },
      { ...market, installedRoot: "string", alreadyAdded: "boolean" },
      ["source"],
    )) ??
    (await rpc(
      "marketplace/remove",
      "MarketplaceRemove",
      market,
      { ...market, installedRoot: "string" },
      ["marketplaceName"],
    )) ??
    (await rpc(
      "marketplace/upgrade",
      "MarketplaceUpgrade",
      market,
      {
        "selectedMarketplaces[]": "string",
        "upgradedRoots[]": "string",
        errors: "array",
      },
      ["marketplaceName"],
    ));

  const checks: Record<NativeCapability, Issue> = {
    configRead,
    permissionProfiles: profiles,
    permissionPolicy,
    permissionDefaults,
    memories,
    memoryMode,
    pluginCatalog,
    marketplaceSources,
    windowTitle: settings({ tui: "object", "tui.terminal_title[]": "string" }),
    statusLine: settings({
      tui: "object",
      "tui.status_line[]": "string",
      "tui.status_line_use_colors": "boolean",
    }),
    syntaxTheme: settings({ tui: "object", "tui.theme": "string" }),
    sessionPicker: settings({ tui: "object", "tui.session_picker_view": ["dense", "comfortable"] }),
    reasoningSummary: settings({
      model_reasoning_summary: ["auto", "concise", "detailed", "none"],
    }),
    nativePresets: settings({ tui: "object", "tui.presets": "object" }),
  };
  const issues: CapabilityIssues = {};
  for (const key of nativeCapabilities) if (checks[key]) issues[key] = checks[key];
  return capabilityState(issues);
}
