import { z } from "zod";
import { configFile, exclusiveConfig } from "./config-file.mts";
import { Problem, type connectNative } from "./native.mts";
import { hash } from "./runtime.mts";

const key = "tui.vim_mode_default";
const stale = () => new Problem("Vim 默认设置已变化，请重新读取");
export const vimRequest = z.discriminatedUnion("op", [
  z.strictObject({ op: z.literal("read") }),
  z.strictObject({
    op: z.literal("save"),
    enabled: z.boolean(),
    version: z.string().regex(/^[a-f\d]{64}$/),
  }),
]);

export async function vimSettings(
  native: Awaited<ReturnType<typeof connectNative>>,
  a: z.infer<typeof vimRequest>,
  checkSession: () => void,
) {
  if (native.state().version !== "0.177.4")
    throw new Problem("当前 CLI 未验证 Vim 默认设置");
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
    const resolved = z
      .boolean()
      .nullish()
      .safeParse(config?.tui?.vim_mode_default);
    if (
      !resolved.success ||
      !config ||
      !origins ||
      typeof layer?.version !== "string"
    )
      throw new Problem("CLI 未公开兼容的 Vim 默认设置");
    const origin = origins[key] ?? origins.tui;
    const locked = !!origin && !isUser(origin.name);
    if (generation !== native.state().generation) throw stale();
    const enabled = resolved.data ?? false;
    return {
      generation,
      file,
      layer,
      view: {
        enabled,
        locked,
        version: hash(
          JSON.stringify([
            generation,
            file.version,
            layer.version,
            enabled,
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
    if (before.view.locked) throw new Problem("Vim 默认设置受管理员配置覆盖");
    checkSession();
    if (a.enabled === before.view.enabled) return before.view;
    const written = await native.call("config/batchWrite", {
      edits: [{ keyPath: key, mergeStrategy: "replace", value: a.enabled }],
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
      after.view.enabled !== a.enabled
    )
      throw new Problem("请刷新后核对 CLI Vim 默认设置");
    return after.view;
  });
}
