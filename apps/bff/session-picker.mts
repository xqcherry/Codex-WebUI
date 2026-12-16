import { z } from "zod";
import { configFile, documentOf, exclusiveConfig } from "./config-file.mts";
import { Problem, type connectNative } from "./native.mts";
import { hash } from "./runtime.mts";

const layout = z.enum(["comfortable", "dense"]);
const key = "tui.session_picker_view";
const tui = z.object({ session_picker_view: layout.nullish() }).nullish();
const stale = () => new Problem("会话布局配置已变化，请重新读取");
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
  if (native.state().version !== "0.177.4")
    throw new Problem("当前 CLI 未验证会话布局设置");
  async function snapshot() {
    const generation = native.state().generation;
    const file = await configFile();
    const { config, origins, layers } = await native.call("config/read", {
      includeLayers: true,
    });
    const isUser = (name: any) =>
      name?.type === "user" && name.file === file.path && name.profile == null;
    const layer =
      Array.isArray(layers) && layers.find((row) => isUser(row?.name));
    const resolve = tui.safeParse(config?.tui);
    const local = tui.safeParse(documentOf(file.original).tui);
    if (
      !resolve.success ||
      !local.success ||
      !config ||
      !origins ||
      typeof layer?.version !== "string"
    )
      throw new Problem("CLI 未公开兼容的会话布局设置");
    const configured = resolve.data?.session_picker_view ?? null;
    const preferred = local.data?.session_picker_view ?? null;
    const origin =
      origins[key] ?? (configured !== null ? origins.tui : undefined);
    const locked = !!origin && !isUser(origin.name);
    // CLI 0.177.4 SessionPickerViewMode::default is Dense.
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
    if (before.view.locked) throw new Problem("会话布局由其他配置层控制");
    checkSession();
    if (a.layout === before.view.preferred) return before.view;
    const written = await native.call("config/batchWrite", {
      edits: [{ keyPath: key, mergeStrategy: "replace", value: a.layout }],
      filePath: before.file.path,
      expectedVersion: before.layer.version,
      reloadUserConfig: false,
    });
    const after = await snapshot();
    if (
      written?.status !== "ok" ||
      written.filePath !== before.file.path ||
      written.version !== after.layer.version ||
      after.generation !== before.generation ||
      after.view.preferred !== a.layout ||
      after.view.effective !== (a.layout ?? "dense")
    )
      throw new Problem("请刷新后核对 CLI 会话布局设置");
    return after.view;
  });
}
