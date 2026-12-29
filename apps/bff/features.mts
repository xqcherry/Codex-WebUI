import { isDeepStrictEqual } from "node:util";
import { z } from "zod";
import { configFile, documentOf, exclusiveConfig } from "./config-file.mts";
import { Problem, type connectNative } from "./native.mts";
import { hash } from "./runtime.mts";

type Native = Awaited<ReturnType<typeof connectNative>>;
const name = z.string().regex(/^[a-z][a-z0-9_]{0,79}$/);
const version = z.string().length(64);
const edit = z.strictObject({ name, enabled: z.boolean() });
export const featureRequest = z.discriminatedUnion("op", [
  z.strictObject({ op: z.literal("read") }),
  z.strictObject({
    op: z.literal("save"),
    version,
    edits: z.array(edit).min(1).max(32),
    expected: version.optional(),
  }),
]);

const page = z.object({
  data: z.array(
    z.object({
      name: z.string(),
      stage: z.string(),
      enabled: z.boolean(),
      defaultEnabled: z.boolean(),
      displayName: z.string().nullable(),
      description: z.string().nullable(),
    }),
  ),
  nextCursor: z.string().nullable(),
});

async function experimentCatalog(native: Native) {
  const result = new Map<string, z.infer<typeof page>["data"][number]>();
  const visited = new Set<string>();
  let cursor: string | null = null;
  do {
    const response = page.parse(
      await native.call("experimentalFeature/list", { cursor, limit: 100 }),
    );
    for (const feature of response.data) {
      if (feature.stage !== "beta" || !name.safeParse(feature.name).success)
        continue;
      if (result.has(feature.name))
        throw new Problem("runtime.duplicateFeature");
      result.set(feature.name, feature);
    }
    cursor = response.nextCursor;
    if (cursor !== null) {
      if (visited.has(cursor) || visited.size >= 30)
        throw new Problem("runtime.featureCursor");
      visited.add(cursor);
    }
  } while (cursor !== null);
  return [...result.values()];
}

// Change only a table of boolean feature flags. The full parsed document must
// match the intended edit; look-alikes inside strings or other tables are not
// allowed to alter unrelated settings.
export function replaceFeatureFlags(
  body: string | null,
  edits: z.infer<typeof edit>[],
) {
  let text = body ?? "";
  const expected = documentOf(body);
  if (expected.features === undefined) expected.features = Object.create(null);
  if (
    !expected.features ||
    typeof expected.features !== "object" ||
    Array.isArray(expected.features)
  )
    throw new Problem("config.featureFormat");
  const flags = expected.features as Record<string, unknown>;
  const eol = text.includes("\r\n") ? "\r\n" : "\n";
  if (text && !text.endsWith("\n")) text += eol;
  for (const { name, enabled } of edits) {
    const field = "(?:" + name + '|"' + name + "\"|'" + name + "')";
    const prefix = "[ \\t]*(?:features|\"features\"|'features')[ \\t]*";
    const header = text.match(
      /^\s*\[\s*(?:features|"features"|'features')\s*\][ \t]*(?:#[^\r\n]*)?\r?\n/m,
    );
    const key = (extra = "") =>
      new RegExp(
        "^(" +
          extra +
          "[ \\t]*" +
          field +
          "[ \\t]*=[ \\t]*)(?:true|false)(?=[ \\t]*(?:#|\\r?$))",
        "m",
      );
    const dotted = key(prefix + "\\.[ \\t]*");
    const inline = new RegExp(
      "^(" +
        prefix +
        "=[ \\t]*\\{)([^{}\\r\\n]*)(\\}[ \\t]*(?:#[^\\r\\n]*)?)(?=\\r?$)",
      "m",
    );
    if (dotted.test(text)) {
      text = text.replace(dotted, (_, start) => start + String(enabled));
    } else if (header && header.index !== undefined) {
      const start = header.index + header[0].length;
      const tail = text.slice(start);
      const end = tail.search(/^[ \t]*\[/m);
      const table = end < 0 ? tail : tail.slice(0, end);
      const entry = key();
      text =
        text.slice(0, start) +
        (entry.test(table)
          ? table.replace(entry, (_, start) => start + String(enabled))
          : name + " = " + enabled + eol + table) +
        (end < 0 ? "" : tail.slice(end));
    } else if (inline.test(text)) {
      const entry = new RegExp(
        "((?:^|,)[ \\t]*" +
          field +
          "[ \\t]*=[ \\t]*)(?:true|false)(?=[ \\t]*(?:,|$))",
      );
      text = text.replace(inline, (_, start, values: string, end) => {
        const changed = entry.test(values)
          ? values.replace(entry, (_, prefix) => prefix + String(enabled))
          : (values.trimEnd() ? values.trimEnd() + ", " : values) +
            name +
            " = " +
            enabled +
            " ";
        return start + changed + end;
      });
    } else if (!Object.keys(flags).length) {
      text +=
        (text && !text.endsWith("\n") ? eol : "") +
        eol +
        "[features]" +
        eol +
        name +
        " = " +
        enabled +
        eol;
    } else {
      // Append a root dotted key before any TOML table.
      text = "features." + name + " = " + enabled + eol + text;
    }
    flags[name] = enabled;
  }
  if (
    Buffer.byteLength(text) > 1024 * 1024 ||
    !isDeepStrictEqual(expected, documentOf(text))
  )
    throw new Problem("config.featureFormat");
  return text;
}

export async function experimentalFeatures(
  native: Native,
  a: z.infer<typeof featureRequest>,
) {
  if (!native.state().experimentalFeatures)
    throw new Problem("runtime.featuresUnsupported");
  async function snapshot() {
    const file = await configFile();
    const { requirements } = await native.call("configRequirements/read", {});
    const local = documentOf(file.original).features as
      Record<string, unknown> | undefined;
    const features = (await experimentCatalog(native)).map((f) => ({
      ...f,
      configured: typeof local?.[f.name] === "boolean" ? local[f.name] : null,
      managed: typeof requirements?.featureRequirements?.[f.name] === "boolean",
    }));
    const version = hash(
      JSON.stringify([file.version, features, native.state().generation]),
    );
    return { file, features, version };
  }
  const state = await snapshot();
  const { file, features, version } = state;
  if (a.op === "read") return { path: file.path, features, version };
  if (a.version !== version) throw new Problem("config.featuresChanged");
  const edits = [...a.edits].sort((x, y) => x.name.localeCompare(y.name));
  if (new Set(edits.map((e) => e.name)).size !== edits.length)
    throw new Problem("config.featureDuplicate");
  const changes = edits.map(({ name, enabled }) => {
    const feature = features.find((item) => item.name === name);
    if (!feature || feature.managed || enabled === feature.enabled)
      throw new Problem("config.featureManaged");
    return { name, label: feature.displayName, from: feature.enabled, enabled };
  });
  const next = replaceFeatureFlags(file.original, edits);
  const expected = hash(JSON.stringify([version, next]));
  if (!a.expected) return { expected, changes, path: file.path };
  if (a.expected !== expected) throw new Problem("config.previewChanged");
  return exclusiveConfig(async () => {
    if ((await snapshot()).version !== version)
      throw new Problem("config.featuresChanged");
    await file.commit(next, async () => {
      const after = await experimentCatalog(native);
      for (const { name, enabled } of edits)
        if (after.find((feature) => feature.name === name)?.enabled !== enabled)
          throw new Problem("config.featureUnconfirmed");
    });
    return { saved: true };
  });
}
