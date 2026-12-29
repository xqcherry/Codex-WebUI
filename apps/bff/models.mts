import { z } from "zod";
import { Problem, type connectNative } from "./native.mts";
const model = z.object({
  model: z.string(),
  displayName: z.string(),
  isDefault: z.boolean(),
  description: z.string().nullish(),
  defaultReasoningEffort: z.string().nullish(),
  hidden: z.boolean(),
  inputModalities: z.array(z.string()),
  serviceTiers: z
    .array(
      z.object({ id: z.string(), name: z.string(), description: z.string() }),
    )
    .nullish(),
  defaultServiceTier: z.string().nullish(),
  supportedReasoningEfforts: z.array(z.object({ reasoningEffort: z.string() })),
});
type Native = Awaited<ReturnType<typeof connectNative>>;
async function readModels(native: Native) {
  const results = [];
  let cursor: string | null = null;
  do {
    const page = await native.call("model/list", { cursor });
    for (const raw of page.data) {
      const m = model.parse(raw);
      if (!m.hidden)
        results.push({
          model: m.model,
          label: m.displayName,
          description: m.description?.slice(0, 500),
          defaultEffort: m.defaultReasoningEffort,
          default: m.isDefault,
          images: m.inputModalities.includes("image"),
          efforts: m.supportedReasoningEfforts.map((v) => v.reasoningEffort),
          fastTier: native.state().fastMode
            ? m.serviceTiers?.find((tier) => tier.id === "priority")
            : undefined,
          defaultServiceTier: native.state().serviceTiers
            ? (m.defaultServiceTier ?? undefined)
            : undefined,
        });
    }
    if (!page.nextCursor || cursor === page.nextCursor) break;
    cursor = page.nextCursor;
  } while (cursor);
  return results;
}
let cached:
  | { generation: number; until: number; models: ReturnType<typeof readModels> }
  | undefined;
export function invalidateCatalog() {
  cached = undefined;
}
export function catalog(native: Native) {
  const { generation, online } = native.state();
  if (!online) throw new Problem("provider.catalogUnavailable");
  if (
    !cached ||
    cached.generation !== generation ||
    cached.until < Date.now()
  ) {
    const models = readModels(native);
    cached = { generation, until: Date.now() + 60000, models };
    models.catch(() => {
      if (cached?.models === models) cached = undefined;
    });
  }
  return cached.models;
}
export async function modelDefaults(native: Native, cwd?: string) {
  const { config } = await native.call("config/read", {
    cwd,
    includeLayers: false,
  });
  return {
    provider:
      typeof config.model_provider === "string" &&
      /^[a-zA-Z0-9_-]{1,64}$/.test(config.model_provider)
        ? config.model_provider
        : undefined,
    model: typeof config.model === "string" ? config.model : "",
    fastEnabled:
      native.state().fastMode && config.features?.fast_mode !== false,
    inheritsOtherTier:
      typeof config.service_tier === "string" &&
      config.service_tier &&
      !tierName(config.service_tier)
        ? true
        : undefined,
    serviceTier: native.state().serviceTiers
      ? tierName(config.service_tier)
      : undefined,
    effort:
      typeof config.model_reasoning_effort === "string"
        ? config.model_reasoning_effort
        : "",
  };
}
export async function checkModel(
  native: Native,
  name: string | undefined,
  effort: string | undefined,
  image: boolean,
  cwd?: string,
) {
  if (!name && !image && !effort) return;
  const selected = name || (await modelDefaults(native, cwd)).model;
  const options = await catalog(native);
  const match = options.find((m) =>
    selected ? m.model === selected : m.default,
  );
  if (name && !match) throw new Problem("provider.modelUnavailable");
  if (effort && !match?.efforts.includes(effort))
    throw new Problem("provider.effortUnsupported");
  if (image && match && !match.images)
    throw new Problem("provider.imagesUnsupported");
}

export function tierName(value: unknown) {
  if (value === "fast" || value === "priority") return "priority";
  if (value === "default" || value === "standard") return "default";
}

export async function inheritedTier(
  native: Native,
  selected: string | undefined,
  cwd?: string,
) {
  const defaults = await modelDefaults(native, cwd);
  if (defaults.inheritsOtherTier) return undefined;
  if (defaults.serviceTier) return defaults.serviceTier;
  const name = selected || defaults.model;
  const model = (await catalog(native)).find((m) =>
    name ? m.model === name : m.default,
  );
  return tierName(model?.defaultServiceTier) ?? "default";
}

export async function checkFastTier(
  native: Native,
  selected: string | undefined,
  cwd?: string,
) {
  const defaults = await modelDefaults(native, cwd);
  if (!defaults.fastEnabled) throw new Problem("runtime.fastUnsupported");
  const name = selected || defaults.model;
  const model = (await catalog(native)).find((m) =>
    name ? m.model === name : m.default,
  );
  if (!model?.fastTier) throw new Problem("provider.fastUnsupported");
}
