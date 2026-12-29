import {
  managedSetting,
  pickerLayout as layout,
} from "./config-capabilities.mts";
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

const key = "tui.session_picker_view";
const tui = z.object({ session_picker_view: layout.nullish() }).nullish();
const stale = () => new Problem("config.pickerChanged");
export const sessionPickerRequest = z.discriminatedUnion("op", [
  z.strictObject({ op: z.literal("read") }),
  z.strictObject({
    op: z.literal("save"),
    layout: layout.nullable(),
    version: z.string().regex(/^[a-f\d]{64}$/),
  }),
]);

export async function sessionPickerSettings(
  native: Awaited<ReturnType<typeof connectNative>>,
  a: z.infer<typeof sessionPickerRequest>,
  checkSession: () => void,
) {
  requireCapability(native, "sessionPicker");
  async function snapshot() {
    const generation = native.state().generation;
    const file = await configFile();
    const { config, origins, layer } = await readSettings(
      native,
      "sessionPicker",
      file.path,
    );
    const local = tui.safeParse(documentOf(file.original).tui);
    if (!local.success) throw new Problem("runtime.pickerUnsupported");
    const configured = config.tui?.session_picker_view ?? null;
    const preferred = local.data?.session_picker_view ?? null;
    const locked =
      !!layer.disabledReason || managedSetting(origins, key, file.path);
    const effective = configured ?? "dense";
    if (
      (!locked && configured !== preferred) ||
      generation !== native.state().generation
    )
      throw stale();
    return {
      generation,
      file,
      layer,
      view: {
        preferred,
        effective,
        locked,
        version: hash(
          JSON.stringify([
            generation,
            file.version,
            layer.version,
            preferred,
            effective,
            locked,
          ]),
        ),
      },
    };
  }
  if (a.op === "read") {
    const { view } = await snapshot();
    checkSession();
    return view;
  }
  return exclusiveConfig(async () => {
    const before = await snapshot();
    if (a.version !== before.view.version) throw stale();
    if (before.view.locked) throw new Problem("config.pickerManaged");
    checkSession();
    if (a.layout === before.view.preferred) return before.view;
    const after = await writeSettings(
      native,
      "sessionPicker",
      before,
      [{ keyPath: key, value: a.layout }],
      snapshot,
    );
    if (
      after.view.preferred !== a.layout ||
      after.view.effective !== (a.layout ?? "dense")
    )
      throw new Problem("config.pickerUnknown");
    return after.view;
  });
}
