import { mkdtemp, realpath, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { isDeepStrictEqual } from "node:util";
import { z } from "zod";
import type { CapabilityIssues } from "../../packages/protocol/src/native-capabilities.mts";
import { nativeApproval, reviewerId } from "../../packages/protocol/src/permission-preset.mts";
import { capabilityState } from "./capability-schema.mts";

export const pickerLayout = z.enum(["comfortable", "dense"]);
export const summaryStyle = z.enum(["auto", "concise", "detailed", "none"]);
export const surfaceFields = z.array(z.string().min(1).max(128)).max(128);
export const denyRequests = {
  granular: {
    sandbox_approval: false,
    rules: false,
    skill_approval: false,
    request_permissions: false,
    mcp_elicitations: false,
  },
};
const tui = (fields: z.ZodRawShape) => z.object({ tui: z.object(fields).nullish() });
const settings = {
  permissionDefaults: z.object({
    default_permissions: z.string().min(1).max(256).nullish(),
    approvals_reviewer: reviewerId.nullish(),
    sandbox_mode: z.enum(["read-only", "workspace-write", "danger-full-access"]).nullish(),
    approval_policy: nativeApproval.nullish(),
  }),
  memories: z.object({
    features: z.object({ memories: z.boolean().optional() }).nullish(),
    memories: z
      .object({
        use_memories: z.boolean().optional(),
        generate_memories: z.boolean().optional(),
      })
      .nullish(),
  }),
  windowTitle: tui({ terminal_title: surfaceFields.nullish() }),
  statusLine: tui({
    status_line: surfaceFields.nullish(),
    status_line_use_colors: z.boolean().nullish(),
  }),
  syntaxTheme: tui({ theme: z.string().max(512).nullish() }),
  sessionPicker: tui({ session_picker_view: pickerLayout.nullish() }),
  reasoningSummary: z.object({ model_reasoning_summary: summaryStyle.nullish() }),
  nativePresets: tui({ presets: z.record(z.string(), z.unknown()).nullish() }),
  marketplaceSources: z.object({
    marketplaces: z.record(z.string(), z.unknown()).nullish(),
    plugins: z.record(z.string(), z.unknown()).nullish(),
  }),
};
export type ConfigCapability = keyof typeof settings;
const origin = z.object({
  type: z.string().min(1),
  file: z.string().optional(),
  profile: z.string().nullish(),
  dotCodexFolder: z.string().optional(),
});
const layerVersion = z.string().min(1);
const layered = z.object({
  origins: z.record(z.string(), z.object({ name: origin })),
  layers: z.array(
    z.object({ name: origin, version: layerVersion, disabledReason: z.string().nullish() }),
  ),
});
export function isUserLayer(name: any, file: string) {
  return name?.type === "user" && name.file === file && name.profile == null;
}

export function configFieldIssue(key: ConfigCapability, config: unknown) {
  const parsed = settings[key].safeParse(config);
  if (!parsed.success) return ["config", ...parsed.error.issues[0].path].join(".");
}

// Validate only the feature being used. An absent value is not a type
// mismatch; a malformed parent, origin or optimistic lock is not a default.
export function inspectConfig(key: ConfigCapability, raw: any, file: string) {
  const result = layered.safeParse(raw);
  if (!result.success) return { issue: String(result.error.issues[0].path[0] ?? "config/read") };
  const layers = raw.layers.filter((v: any) => isUserLayer(v.name, file));
  if (layers.length !== 1) return { issue: "layers.user" };
  const layer = layers[0];
  const issue = configFieldIssue(key, raw.config) ?? configFieldIssue(key, layer.config);
  return { issue, layer };
}

// Array items can have individual origins (e.g. tui.status_line.0).
export function managedSetting(
  origins: Record<string, any>,
  path: string,
  file: string,
  projectFolder?: string,
) {
  return Object.entries(origins).some(
    ([k, v]) =>
      (k === path || k.startsWith(path + ".") || path.startsWith(k + ".")) &&
      !isUserLayer(v.name, file) &&
      !(projectFolder && v.name.type === "project" && v.name.dotCodexFolder === projectFolder),
  );
}

type Edits = Record<string, unknown>;
const samples = {
  permissionDefaults: [
    {
      default_permissions: ":read-only",
      approvals_reviewer: "auto_review",
      sandbox_mode: "read-only",
      approval_policy: denyRequests,
    },
  ],
  memories: [
    {
      "features.memories": true,
      "memories.use_memories": false,
      "memories.generate_memories": false,
    },
  ],
  windowTitle: [{ "tui.terminal_title": ["project-name"] }],
  statusLine: [{ "tui.status_line": ["project-name"], "tui.status_line_use_colors": false }],
  syntaxTheme: [{ "tui.theme": "catppuccin-latte" }, { "tui.theme": null }],
  sessionPicker: [...pickerLayout.options, null].map((layout) => ({
    "tui.session_picker_view": layout,
  })),
  reasoningSummary: [...summaryStyle.options, null].map((style) => ({
    model_reasoning_summary: style,
  })),
  nativePresets: [{ "tui.presets.1": { input: "/new", label: "Probe" } }],
} satisfies Record<Exclude<ConfigCapability, "marketplaceSources">, Edits[]>;
type Sample = keyof typeof samples;
type Call = (method: string, params: unknown, timeoutMs?: number) => Promise<any>;
type Worker = {
  call: Call;
  send: (packet: unknown) => void;
  close: () => Promise<void>;
};

function reflected(config: any, path: string, value: unknown) {
  const result = path.split(".").reduce((v, k) => v?.[k], config);
  return value === null ? result == null : isDeepStrictEqual(value, result);
}

// Only the disposable worker receives these writes. A generic TOML writer
// may accept an unknown key and even persist it in layers[].config; require
// the typed effective Config and the write receipt to agree as well.
async function verifyKey(call: Call, filePath: string, key: Sample) {
  for (const sample of samples[key]) {
    const before = await call("config/read", { includeLayers: true }, 2000);
    const { issue, layer } = inspectConfig(key, before, filePath);
    if (issue) return "config/read · " + issue;
    const edits = Object.entries(sample).map(([keyPath, value]) => ({
      keyPath,
      value,
      mergeStrategy: "replace",
    }));
    const sent = { edits, filePath, expectedVersion: layer.version, reloadUserConfig: false };
    const receipt = await call("config/batchWrite", sent, 2000);
    const after = await call("config/read", { includeLayers: true }, 2000);
    const next = inspectConfig(key, after, filePath);
    if (next.issue) return "config/read · " + next.issue;
    if (
      receipt?.filePath !== filePath ||
      receipt.version !== next.layer.version ||
      receipt.version === layer.version ||
      !["ok", "okOverridden"].includes(receipt.status)
    )
      return "config/batchWrite · " + edits[0].keyPath;
    for (const { keyPath, value } of edits) {
      if (
        !reflected(next.layer.config, keyPath, value) ||
        (!managedSetting(after.origins, keyPath, filePath) &&
          !reflected(after.config, keyPath, value))
      )
        return "config/read · " + keyPath;
    }
    if (sample !== samples[key][0]) continue;
    // Negative controls distinguish an optimistic, typed writer from a
    // generic store that echoes any key. Never run these on the live home.
    const rejects = (expectedVersion: string, edits: Edits[], reason: string) =>
      call("config/batchWrite", { ...sent, expectedVersion, edits }, 2000).then(
        () => false,
        (error) => {
          if (error?.configError !== reason) throw error;
          return true;
        },
      );
    if (!(await rejects(layer.version, edits, "configVersionConflict")))
      return "config/batchWrite · expectedVersion";
    for (const edit of edits)
      if (!(await rejects(receipt.version, [{ ...edit, value: 42 }], "configValidationError")))
        return "config/batchWrite · " + edit.keyPath;
    const checked = inspectConfig(
      key,
      await call("config/read", { includeLayers: true }, 2000),
      filePath,
    );
    if (checked.issue || checked.layer.version !== receipt.version)
      return "config/batchWrite · " + edits[0].keyPath;
  }
}

export async function configCapabilities(
  protocol: CapabilityIssues,
  read: Call,
  liveHome: string,
  openWorker: (folder: string) => Worker,
  capabilities?: { experimentalApi: boolean },
) {
  const issues = { ...protocol };
  const keys = Object.keys(settings) as ConfigCapability[];
  // A transient live read failure is retryable from the relevant panel;
  // never store it as evidence of a missing protocol.
  if (keys.some((key) => !issues[key])) {
    const current = await read("config/read", { includeLayers: true }, 3000).catch(() => undefined);
    if (current !== undefined) {
      for (const key of keys) {
        if (issues[key]) continue;
        const { issue } = inspectConfig(key, current, join(liveHome, "config.toml"));
        if (issue) issues[key] = { kind: "incompatible", detail: "config/read · " + issue };
      }
    }
  }
  const pending = (Object.keys(samples) as Sample[]).filter((k) => !issues[k]);
  // Reuse a healthy worker. A failed or timed-out writer might have left
  // unusable TOML behind; never use that profile to judge the next feature.
  const deadline = Date.now() + 8000;
  while (pending.length && Date.now() < deadline) {
    let folder: string | undefined;
    let worker: Worker | undefined;
    try {
      folder = await mkdtemp(join(await realpath(tmpdir()), "webui-config-probe-"));
      worker = openWorker(folder);
      const init = await worker.call(
        "initialize",
        {
          capabilities,
          clientInfo: { name: "codex-webui-config-probe", version: "1" },
        },
        2500,
      );
      if (init?.codexHome !== folder) throw Error();
      worker.send({ method: "initialized" });
      const file = join(folder, "config.toml");
      while (pending.length && Date.now() < deadline) {
        const key = pending.shift()!;
        let method = "config/read";
        try {
          const detail = await verifyKey(
            (rpc, params, timeout) => {
              method = rpc;
              return worker!.call(rpc, params, timeout);
            },
            file,
            key,
          );
          if (!detail) continue;
          issues[key] = { kind: "incompatible", detail };
        } catch (error) {
          const code = (error as { configError?: string })?.configError;
          const field =
            code === "configVersionConflict" ? "expectedVersion" : Object.keys(samples[key][0])[0];
          issues[key] = { kind: code ? "incompatible" : "runtime", detail: method + " · " + field };
        }
        break;
      }
    } catch {
      break;
    } finally {
      await worker?.close();
      if (folder)
        await rm(folder, { force: true, recursive: true, maxRetries: 3 }).catch(() =>
          console.warn("CLI 配置探测临时目录清理失败"),
        );
    }
  }
  for (const key of pending)
    issues[key] = {
      kind: "runtime",
      detail: Date.now() >= deadline ? "config/read · timeout" : "config/read · initialize",
    };
  return capabilityState(issues);
}
