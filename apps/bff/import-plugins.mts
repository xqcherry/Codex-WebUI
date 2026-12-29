import { constants } from "node:fs";
import { open, readdir, realpath } from "node:fs/promises";
import { join } from "node:path";
import { z } from "zod";
import { configFile, exclusiveConfig } from "./config-file.mts";
import { NativeRejection, Problem, type connectNative } from "./native.mts";
import { hash, home, profile } from "./runtime.mts";

const source = z.enum(["claude-code", "cursor"]);
const name = z
  .string()
  .min(1)
  .max(120)
  .regex(/^[a-z0-9][a-z0-9._-]*$/i);
const token = z.string().regex(/^[a-f0-9]{64}$/);
const selection = { migrationSource: source, marketplace: name, plugin: name };
export const pluginImportRequest = z.discriminatedUnion("op", [
  z.strictObject({ op: z.literal("scan"), migrationSource: source }),
  z.strictObject({ op: z.literal("preview"), ...selection }),
  z.strictObject({ op: z.literal("apply"), ...selection, expected: token }),
]);
type Request = z.infer<typeof pluginImportRequest>;
type Native = Awaited<ReturnType<typeof connectNative>>;
const inventory = z.object({
  items: z
    .array(
      z.object({
        itemType: z.string(),
        cwd: z.string().nullish(),
        details: z.unknown(),
      }),
    )
    .max(256),
});
const groups = z.object({
  plugins: z
    .array(
      z.object({
        marketplaceName: name,
        pluginNames: z.array(name).max(128),
      }),
    )
    .max(64),
});
const installed = z.object({
  marketplaceLoadErrors: z.array(z.unknown()).optional(),
  marketplaces: z.array(
    z.object({
      name: z.string(),
      plugins: z.array(
        z.object({
          id: z.string(),
          installed: z.boolean(),
          enabled: z.boolean(),
        }),
      ),
    }),
  ),
});
const idResult = z.object({ importId: z.string().uuid() });
const completed = idResult.extend({
  itemTypeResults: z
    .array(
      z.object({
        itemType: z.literal("PLUGINS"),
        successes: z.array(
          z.object({ target: z.string().nullish(), cwd: z.string().nullish() }),
        ),
        failures: z.array(z.unknown()),
      }),
    )
    .length(1),
});
const invalid = () => new Problem("integration.pluginList");
const stale = () => new Problem("integration.pluginSourceChanged");
const uncertain = () => new Problem("integration.pluginImportUnknown");
const missing = (e: unknown) => (e as NodeJS.ErrnoException).code === "ENOENT";

async function catalog(
  native: Native,
  migrationSource: z.infer<typeof source>,
) {
  const result = inventory.safeParse(
    await native.call("externalAgentConfig/detect", {
      migrationSource,
      includeHome: true,
      cwds: [],
      maxSessions: 0,
    }),
  );
  if (!result.success) throw invalid();
  const rows = new Map<string, { marketplace: string; plugin: string }>();
  for (const item of result.data.items) {
    if (item.itemType !== "PLUGINS") continue;
    const details = groups.safeParse(item.details);
    if (item.cwd || !details.success) throw invalid();
    for (const { marketplaceName, pluginNames } of details.data.plugins)
      for (const plugin of pluginNames)
        rows.set(plugin + "@" + marketplaceName, {
          marketplace: marketplaceName,
          plugin,
        });
    if (rows.size > 256) throw invalid();
  }
  return rows;
}

async function metadata(path: string) {
  const checked = await realpath(path).catch((e) => {
    if (missing(e)) return null;
    throw stale();
  });
  if (!checked) return null;
  const fd = await open(
    checked,
    constants.O_RDONLY | constants.O_NONBLOCK | constants.O_NOFOLLOW,
  );
  try {
    const before = await fd.stat({ bigint: true });
    if (
      !before.isFile() ||
      before.uid !== BigInt(profile.uid!) ||
      before.size > 2n * 1024n * 1024n
    )
      throw stale();
    const buffer = Buffer.alloc(Number(before.size));
    const { bytesRead } = await fd.read(buffer, 0, buffer.length, 0);
    if (
      bytesRead !== buffer.length ||
      (await fd.stat({ bigint: true })).ctimeNs !== before.ctimeNs
    )
      throw stale();
    return [checked, hash(buffer.toString("base64"))];
  } finally {
    await fd.close();
  }
}

async function sourceRevision(migrationSource: z.infer<typeof source>) {
  const root = join(
    profile.homeDirectory,
    migrationSource === "claude-code" ? ".claude" : ".cursor",
  );
  if (migrationSource === "claude-code")
    return Promise.all(
      [
        "settings.json",
        "settings.local.json",
        "plugins/known_marketplaces.json",
      ].map((path) => metadata(join(root, path))),
    );
  const marketplaces = join(root, "plugins/marketplaces");
  const entries = await readdir(marketplaces, { withFileTypes: true }).catch(
    (e) => {
      if (missing(e)) return [];
      throw stale();
    },
  );
  if (entries.length > 128) throw stale();
  return [
    await metadata(join(root, "cli-config.json")),
    await Promise.all(
      entries
        .filter((e) => e.isDirectory())
        .map((e) => e.name)
        .sort()
        .map((directory) =>
          metadata(
            join(marketplaces, directory, ".cursor-plugin/marketplace.json"),
          ),
        ),
    ),
  ];
}

const unresolved = new WeakMap<Native, number>();
async function submit(
  native: Native,
  a: Extract<Request, { op: "apply" }>,
  generation: number,
) {
  let importId: string | undefined;
  let finish: (value: z.infer<typeof completed> | null) => void;
  const result = new Promise<z.infer<typeof completed> | null>((resolve) => {
    finish = resolve;
  });
  let early: unknown[] = [];
  const consume = (params: unknown) => {
    if (idResult.safeParse(params).data?.importId !== importId) return;
    const receipt = completed.safeParse(params);
    unresolved.delete(native);
    finish(receipt.data ?? null);
  };
  const notice = (e: { method?: string; params?: unknown }) => {
    if (e.method !== "externalAgentConfig/import/completed") return;
    if (importId) consume(e.params);
    else if (early.length < 8) early.push(e.params);
  };
  const lost = () => finish(null);
  native.events.on("notice", notice);
  native.events.once("lost", lost);
  const timeout = setTimeout(lost, 90000).unref();
  const id = a.plugin + "@" + a.marketplace;
  unresolved.set(native, generation);
  try {
    const response = idResult.safeParse(
      await native.call(
        "externalAgentConfig/import",
        {
          migrationSource: a.migrationSource,
          migrationItems: [
            {
              itemType: "PLUGINS",
              description: "Install selected user plugin",
              details: {
                plugins: [
                  { marketplaceName: a.marketplace, pluginNames: [a.plugin] },
                ],
              },
            },
          ],
        },
        85000,
      ),
    );
    if (!response.success) throw uncertain();
    importId = response.data.importId;
    early.forEach(consume);
    early = [];
    const receipt = await result;
    if (!receipt || native.state().generation !== generation) throw uncertain();
    const { successes, failures } = receipt.itemTypeResults[0];
    if (failures.length && !successes.length)
      throw new Problem("integration.pluginInstallFailed");
    if (
      failures.length ||
      successes.length !== 1 ||
      successes[0].target !== id ||
      successes[0].cwd
    )
      throw uncertain();
    const readback = installed.safeParse(
      await native.call("plugin/installed", { cwds: [] }),
    );
    if (
      !readback.success ||
      !readback.data.marketplaces.some(
        (m) =>
          m.name === a.marketplace &&
          m.plugins.some((p) => p.id === id && p.installed && p.enabled),
      )
    )
      throw uncertain();
    return { id, installed: true, enabled: true };
  } catch (e) {
    if (e instanceof NativeRejection && importId === undefined) {
      unresolved.delete(native);
      throw new Problem("integration.pluginInstallFailed");
    }
    throw e;
  } finally {
    clearTimeout(timeout);
    native.events.off("notice", notice);
    native.events.off("lost", lost);
    // On timeout, do not resend a mutation to this app-server. A late receipt
    // can clear the gate; otherwise a new app-server generation is required.
    if (
      unresolved.get(native) === generation &&
      native.state().generation === generation
    ) {
      const late = (e: { method?: string; params?: unknown }) => {
        notice(e);
        if (!unresolved.has(native)) cleanup();
      };
      const cleanup = () => {
        native.events.off("notice", late);
        native.events.off("lost", cleanup);
      };
      native.events.on("notice", late);
      native.events.once("lost", cleanup);
    }
  }
}

export async function pluginImport(
  native: Native,
  a: Request,
  lock: () => () => void,
) {
  if (!native.state().projectImport)
    throw new Problem("runtime.pluginImportUnsupported");
  if (a.op === "scan")
    return { rows: [...(await catalog(native, a.migrationSource)).values()] };
  const id = a.plugin + "@" + a.marketplace;
  async function inspect() {
    const generation = native.state().generation;
    const before = hash(
      JSON.stringify([
        (await configFile()).version,
        await sourceRevision(a.migrationSource),
      ]),
    );
    const rows = await catalog(native, a.migrationSource);
    const after = hash(
      JSON.stringify([
        (await configFile()).version,
        await sourceRevision(a.migrationSource),
      ]),
    );
    if (
      before !== after ||
      native.state().generation !== generation ||
      !rows.has(id)
    )
      throw stale();
    return {
      generation,
      expected: hash(
        JSON.stringify([id, a.migrationSource, generation, before]),
      ),
    };
  }
  if (a.op === "preview") {
    const plan = await inspect();
    return { expected: plan.expected, destination: home };
  }
  return exclusiveConfig(async () => {
    const { generation, expected } = await inspect();
    if (expected !== a.expected) throw stale();
    if (unresolved.get(native) === generation) throw uncertain();
    const release = lock();
    try {
      return await submit(native, a, generation);
    } finally {
      release();
    }
  });
}
