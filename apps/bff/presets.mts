import { isDeepStrictEqual } from "node:util";
import { z } from "zod";
import { configFile, documentOf, exclusiveConfig } from "./config-file.mts";
import { Problem, type connectNative } from "./native.mts";
import { hash } from "./runtime.mts";

const slot = z.string().regex(/^[0-9]$/);
const stamp = z.string().regex(/^[a-f0-9]{64}$/);
const preset = z.strictObject({
  input: z
    .string()
    .max(16000)
    .refine((value) => !!value.trim() && !value.includes("\0")),
  label: z.string().trim().min(1).max(120).nullable(),
});
export const presetRequest = z.discriminatedUnion("op", [
  z.strictObject({ op: z.literal("read") }),
  z.strictObject({
    op: z.literal("save"),
    slot,
    preset: preset.nullable(),
    version: stamp,
    expected: stamp.optional(),
  }),
]);
const nativePreset = z.object({
  input: z.string(),
  label: z
    .string()
    .nullish()
    .transform((v) => v ?? null),
});
const fromDocument = z.object({
  tui: z
    .object({
      presets: z.record(slot, nativePreset).optional(),
    })
    .optional(),
});

type Native = Awaited<ReturnType<typeof connectNative>>;

export async function presets(
  native: Native,
  request: z.infer<typeof presetRequest>,
) {
  async function snapshot() {
    const file = await configFile();
    const generation = native.state().generation;
    const { config, layers } = await native.call("config/read", {
      includeLayers: true,
    });
    const nativePresets = z
      .record(slot, nativePreset)
      .safeParse(
        config?.tui?.presets ??
          (native.state().version === "0.177.4" && config ? {} : undefined),
      );
    const local = fromDocument.safeParse(documentOf(file.original));
    const user = Array.isArray(layers)
      ? layers.find(
          (layer) =>
            layer?.name?.type === "user" &&
            layer.name.file === file.path &&
            layer.name.profile == null,
        )
      : undefined;
    if (
      !nativePresets.success ||
      !local.success ||
      typeof user?.version !== "string"
    )
      throw new Problem("当前 CLI 未公开兼容的用户预设配置");
    if (generation !== native.state().generation)
      throw new Problem("本机服务切换，请重新读取");
    const saved = local.data.tui?.presets ?? {};
    const rows = Object.entries(nativePresets.data).map(([slot, value]) => ({
      slot,
      ...value,
      editable: isDeepStrictEqual(saved[slot], value),
    }));
    return {
      path: file.path,
      rows,
      saved,
      generation,
      nativeVersion: user.version as string,
      version: hash(
        JSON.stringify([file.version, user.version, generation, rows]),
      ),
    };
  }
  async function edit() {
    const current = await snapshot();
    if (request.op === "read")
      return {
        path: current.path,
        rows: current.rows,
        version: current.version,
      };
    if (request.version !== current.version)
      throw new Problem("预设配置已变化，请重新读取");
    const old = current.saved[request.slot] ?? null;
    const effective = current.rows.find((row) => row.slot === request.slot);
    if (effective ? !effective.editable : old !== null)
      throw new Problem("此预设槽位由其他配置层提供");
    if (isDeepStrictEqual(old, request.preset))
      throw new Problem("预设内容没有变化");

    const expected = hash(
      JSON.stringify([current.version, request.slot, request.preset]),
    );
    if (!request.expected)
      return {
        expected,
        path: current.path,
        before: old,
        after: request.preset,
      };
    if (expected !== request.expected)
      throw new Problem("预设确认内容已变化，请重新预览");

    const key = "tui.presets." + request.slot;
    const put = (keyPath: string, value: unknown) => ({
      keyPath,
      value,
      mergeStrategy: "replace",
    });
    const edits =
      !old || !request.preset
        ? [
            put(
              key,
              request.preset && {
                input: request.preset.input,
                ...(request.preset.label
                  ? { label: request.preset.label }
                  : {}),
              },
            ),
          ]
        : [
            ...(old.input === request.preset.input
              ? []
              : [put(key + ".input", request.preset.input)]),
            ...(old.label === request.preset.label
              ? []
              : [put(key + ".label", request.preset.label)]),
          ];
    // The CLI owns the TOML edit, serialization, optimistic version check
    // and atomic write. Only a single validated digit in the user layer is
    // affected; never request a runtime reload of other settings.
    const result = await native.call("config/batchWrite", {
      edits,
      filePath: current.path,
      expectedVersion: current.nativeVersion,
      reloadUserConfig: false,
    });
    const after = await snapshot();
    if (
      result?.status !== "ok" ||
      result?.filePath !== current.path ||
      result.version !== after.nativeVersion ||
      after.generation !== current.generation ||
      !isDeepStrictEqual(after.saved[request.slot] ?? null, request.preset)
    )
      throw new Problem("CLI 写入已返回，请重新读取以核对预设");
    return { path: after.path, rows: after.rows, version: after.version };
  }
  return request.op === "save" && request.expected
    ? exclusiveConfig(edit)
    : edit();
}
