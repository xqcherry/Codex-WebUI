import { z } from "zod";
import { configFile, documentOf, exclusiveConfig } from "./config-file.mts";
import { Problem, type connectNative } from "./native.mts";
import { authorized } from "./projects.mts";
import { hash } from "./runtime.mts";

const key = "model_reasoning_summary";
const style = z.enum(["auto", "concise", "detailed", "none"]);
const cwd = z.string().min(1).max(4096).optional();
const stale = () => new Problem("推理摘要配置已变化，请重新读取");
const unavailable = () => new Problem("CLI 未返回兼容的推理摘要配置");
export const reasoningSummaryRequest = z.discriminatedUnion("op", [
  z.strictObject({ op: z.literal("read"), cwd }),
  z.strictObject({
    op: z.literal("save"),
    cwd,
    style: style.nullable(),
    version: z.string().regex(/^[a-f\d]{64}$/),
  }),
]);

function summary(config: unknown) {
  const data = style.nullish().safeParse((config as any)?.[key]);
  if (!config || !data.success) throw unavailable();
  return data.data ?? null;
}

export async function reasoningSummary(
  native: Awaited<ReturnType<typeof connectNative>>,
  a: z.infer<typeof reasoningSummaryRequest>,
  checkSession: () => void,
) {
  if (native.state().version !== "0.177.4")
    throw new Problem("当前 CLI 未验证推理摘要设置");
  const project = a.cwd ? await authorized(a.cwd) : undefined;
  async function snapshot() {
    if (project && (await authorized(project)) !== project) throw stale();
    const generation = native.state().generation;
    const file = await configFile();
    const global = await native.call("config/read", { includeLayers: true });
    const isUser = (source: any) =>
      source?.type === "user" &&
      source.file === file.path &&
      source.profile == null;
    const layer = Array.isArray(global.layers)
      ? global.layers.find((row: { name?: unknown }) => isUser(row?.name))
      : undefined;
    if (!global.origins || typeof layer?.version !== "string")
      throw unavailable();
    const globalSource = global.origins[key]?.name;
    const globalStyle = summary(global.config);
    const localStyle = summary(documentOf(file.original));
    const locked = !!globalSource && !isUser(globalSource);
    if (!locked && localStyle !== globalStyle) throw unavailable();

    // Only show the effective value for the authorized current project.
    // This operation never writes a project or a managed config layer.
    const effective = project
      ? await native.call("config/read", { cwd: project, includeLayers: false })
      : global;
    if (!effective.origins) throw unavailable();
    const effectiveStyle = summary(effective.config);
    const overridden =
      !!project &&
      (effective.origins[key]?.name?.type === "project" ||
        effectiveStyle !== globalStyle);
    if (generation !== native.state().generation) throw stale();
    const view = {
      localStyle,
      globalStyle,
      effectiveStyle,
      overridden,
      locked,
    };
    return {
      file,
      layer,
      generation,
      view: {
        ...view,
        version: hash(
          JSON.stringify([
            generation,
            file.version,
            layer.version,
            project ?? null,
            view,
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
    if (before.view.version !== a.version) throw stale();
    if (before.view.locked)
      throw new Problem("用户推理摘要设置由其他配置层控制");
    checkSession();
    if (before.view.localStyle === a.style) return before.view;
    const written = await native.call("config/batchWrite", {
      edits: [{ keyPath: key, mergeStrategy: "replace", value: a.style }],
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
      after.view.localStyle !== a.style ||
      after.view.globalStyle !== a.style
    )
      throw new Problem("请刷新后核对 CLI 推理摘要设置");
    return after.view;
  });
}
