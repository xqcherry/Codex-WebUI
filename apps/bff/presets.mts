import { isDeepStrictEqual } from "node:util";
import { z } from "zod";
import {
  configFile,
  readSettings,
  writeSettings,
  documentOf,
  exclusiveConfig,
} from "./config-file.mts";
import { Problem, requireCapability, type connectNative } from "./native.mts";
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
    const generation = requireCapability(native, "nativePresets");
    const file = await configFile();
    const { config, layer: user } = await readSettings(
      native,
      "nativePresets",
      file.path,
    );
    const nativePresets = z
      .record(slot, nativePreset)
      .safeParse(config.tui?.presets ?? {});
    const local = fromDocument.safeParse(documentOf(file.original));
    if (!nativePresets.success || !local.success || user.disabledReason)
      throw new Problem("runtime.presetsUnsupported");
    if (generation !== native.state().generation)
      throw new Problem("runtime.generationChanged");
    const saved = local.data.tui?.presets ?? {};
    const rows = Object.entries(nativePresets.data).map(([slot, value]) => ({
      slot,
      ...value,
      editable: isDeepStrictEqual(saved[slot], value),
    }));
    return {
      file,
      rows,
      saved,
      generation,
      layer: user,
      version: hash(
        JSON.stringify([file.version, user.version, generation, rows]),
      ),
    };
  }
  async function edit() {
    const current = await snapshot();
    if (request.op === "read")
      return {
        path: current.file.path,
        rows: current.rows,
        version: current.version,
      };
    if (request.version !== current.version)
      throw new Problem("config.presetsChanged");
    const old = current.saved[request.slot] ?? null;
    const effective = current.rows.find((row) => row.slot === request.slot);
    if (effective ? !effective.editable : old !== null)
      throw new Problem("config.presetManaged");
    if (isDeepStrictEqual(old, request.preset))
      throw new Problem("config.presetUnchanged");

    const expected = hash(
      JSON.stringify([current.version, request.slot, request.preset]),
    );
    if (!request.expected)
      return {
        expected,
        path: current.file.path,
        before: old,
        after: request.preset,
      };
    if (expected !== request.expected)
      throw new Problem("config.presetPreview");

    const key = "tui.presets." + request.slot;
    const put = (keyPath: string, value: unknown) => ({ keyPath, value });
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
    const after = await writeSettings(
      native,
      "nativePresets",
      current,
      edits,
      snapshot,
    );
    if (!isDeepStrictEqual(after.saved[request.slot] ?? null, request.preset))
      throw new Problem("config.presetUnknown");
    return { path: after.file.path, rows: after.rows, version: after.version };
  }
  return request.op === "save" && request.expected
    ? exclusiveConfig(edit)
    : edit();
}
