import {
  managedSetting,
  summaryStyle as style,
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
import { authorized } from "./projects.mts";
import { hash } from "./runtime.mts";

const key = "model_reasoning_summary";
const cwd = z.string().min(1).max(4096).optional();
const stale = () => new Problem("config.reasoningChanged");
const unavailable = () => new Problem("runtime.reasoningUnsupported");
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
  requireCapability(native, "reasoningSummary");
  const project = a.cwd ? await authorized(a.cwd) : undefined;
  async function snapshot() {
    if (project && (await authorized(project)) !== project) throw stale();
    const generation = native.state().generation;
    const file = await configFile();
    const global = await readSettings(native, "reasoningSummary", file.path);
    const { layer } = global;
    const globalStyle = summary(global.config);
    const localStyle = summary(documentOf(file.original));
    const locked =
      !!layer.disabledReason || managedSetting(global.origins, key, file.path);
    if (!locked && localStyle !== globalStyle) throw unavailable();

    // Only show the effective value for the authorized current project.
    // This operation never writes a project or a managed config layer.
    const effective = project
      ? await readSettings(native, "reasoningSummary", file.path, project)
      : global;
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
    if (before.view.locked) throw new Problem("config.reasoningManaged");
    checkSession();
    if (before.view.localStyle === a.style) return before.view;
    const after = await writeSettings(
      native,
      "reasoningSummary",
      before,
      [{ keyPath: key, value: a.style }],
      snapshot,
    );
    if (after.view.localStyle !== a.style || after.view.globalStyle !== a.style)
      throw new Problem("config.reasoningUnknown");
    return after.view;
  });
}
