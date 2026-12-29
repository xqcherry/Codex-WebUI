import { z } from "zod";
import { realpath } from "node:fs/promises";
import { join, relative, isAbsolute } from "node:path";
import { authorized } from "./projects.mts";
import {
  pluginEnabled,
  projectPluginId,
  projectPluginText,
} from "./project-plugin-config.mts";
import { configFile, documentOf, exclusiveConfig } from "./config-file.mts";
import {
  NativeRejection,
  Problem,
  nativeResult,
  requireCapability,
  type connectNative,
} from "./native.mts";
import { hash } from "./runtime.mts";

const token = z.string().regex(/^[a-f\d]{64}$/);
const mutation = z.enum(["install", "uninstall"]);
const cwd = z.string().min(1).max(4096);
export const catalogRequest = z.discriminatedUnion("op", [
  z.strictObject({ op: z.literal("list"), cwd: cwd.optional() }),
  z.strictObject({ op: z.literal("inspect"), id: token, cwd: cwd.optional() }),
  z.strictObject({
    op: z.literal("change"),
    id: token,
    action: mutation,
    expected: token,
  }),
  z.strictObject({
    op: z.literal("configure"),
    cwd,
    id: token,
    enabled: z.boolean().nullable(),
    expected: token,
  }),
]);

const summary = z.object({
  id: z.string().min(1).max(500),
  name: z.string().min(1).max(500),
  installed: z.boolean(),
  enabled: z.boolean(),
  installPolicy: z.string(),
  installPolicySource: z.string().nullish(),
  mustShowInstallationInterstitial: z.boolean().nullish(),
  availability: z.string().optional(),
  authPolicy: z.string(),
  source: z.object({ type: z.string(), path: z.string().optional() }),
  localVersion: z.string().nullish(),
  interface: z
    .object({
      displayName: z.string().nullish(),
      shortDescription: z.string().nullish(),
    })
    .nullish(),
});
const inventory = z.object({
  marketplaces: z.array(
    z.object({
      name: z.string().min(1).max(500),
      path: z.string().nullish(),
      plugins: z.array(summary),
    }),
  ),
  marketplaceLoadErrors: z.array(z.unknown()).optional(),
});
const detail = z.object({
  plugin: z.object({
    marketplaceName: z.string(),
    marketplacePath: z.string().nullish(),
    summary,
    description: z.string().nullish(),
    skills: z.array(z.object({ name: z.string() })),
    apps: z.array(z.object({ name: z.string() })),
    mcpServers: z.array(z.string()),
    hooks: z.array(z.object({ eventName: z.string() })),
  }),
});
const installResult = z.object({
  appsNeedingAuth: z.array(z.object({ name: z.string() })),
  authPolicy: z.string(),
});
const uninstallResult = z.strictObject({});
type Native = Awaited<ReturnType<typeof connectNative>>;
export const catalogPending = new WeakMap<Native, number>();
const stale = () => new Problem("integration.catalogChanged");
export const catalogUncertain = () => new Problem("integration.pluginUnknown");
const clean = (value: string, limit = 500) =>
  value
    .replace(/[\p{Cc}\p{Cf}]/gu, " ")
    .trim()
    .slice(0, limit);
const labels = (values: string[]) =>
  [...new Set(values.slice(0, 100).map((value) => clean(value)))].filter(
    Boolean,
  );

type Catalog = z.infer<typeof inventory>;
function installedAt(
  catalog: Catalog,
  market: string,
  path: string,
  identity: string,
) {
  return catalog.marketplaces
    .find((entry) => entry.name === market && entry.path === path)
    ?.plugins.find((plugin) => plugin.id === identity);
}

export async function pluginCatalog(
  native: Native,
  a: z.infer<typeof catalogRequest>,
  checkSession: () => void,
  lockIdle: () => () => void,
) {
  requireCapability(native, "pluginCatalog");
  const scope = "cwd" in a && a.cwd ? await authorized(a.cwd) : undefined;
  const folder = scope && join(scope, ".codex");
  const trusted = () => new Problem("integration.pluginUntrusted");
  const listParams = {
    cwds: scope ? [scope] : [],
    marketplaceKinds: ["local"],
  };

  async function projectConfig() {
    requireCapability(native, "configRead");
    if (!scope || (await authorized(scope)) !== scope) throw stale();
    const raw = await native.call("config/read", {
      cwd: scope,
      includeLayers: true,
    });
    const layer =
      Array.isArray(raw?.layers) &&
      raw.layers.find(
        (row: any) =>
          row?.name?.type === "project" && row.name.dotCodexFolder === folder,
      );
    if (
      !raw?.config ||
      !raw.origins ||
      !Array.isArray(raw.layers) ||
      (layer
        ? layer.disabledReason || typeof layer.version !== "string"
        : raw.config.projects?.[scope]?.trust_level !== "trusted")
    )
      throw trusted();
    return { raw, layer };
  }

  async function inProject(path: string) {
    if (!scope || !isAbsolute(path)) return false;
    const child = relative(scope, path);
    return (
      !!child &&
      !child.startsWith("../") &&
      child !== ".." &&
      !isAbsolute(child) &&
      (await realpath(path).catch(() => null)) === path
    );
  }

  // All selectors are resolved from CLI discovery within the chosen scope.
  // A project read never falls through to the user's marketplaces.
  async function readCatalog() {
    const generation = requireCapability(native, "pluginCatalog");
    if (scope) await projectConfig();
    const nativeList = nativeResult(
      "plugin/list",
      inventory,
      await native.call("plugin/list", listParams),
    );
    const catalog = [];
    for (const market of nativeList.marketplaces) {
      if (!market.path) continue;
      if (
        scope &&
        (![
          join(scope, ".agents/plugins/marketplace.json"),
          join(scope, ".claude-plugin/marketplace.json"),
        ].includes(market.path) ||
          !(await inProject(market.path)))
      )
        continue;
      for (const plugin of market.plugins) {
        if (
          scope &&
          (plugin.source.type !== "local" ||
            !plugin.source.path ||
            !(await inProject(plugin.source.path)))
        )
          continue;
        catalog.push({
          market: market.name,
          path: market.path,
          plugin,
          id: hash(
            JSON.stringify([
              scope ?? null,
              market.name,
              market.path,
              plugin.id,
            ]),
          ),
        });
      }
    }
    const counts = new Map<string, number>();
    for (const { plugin } of catalog)
      counts.set(plugin.id, (counts.get(plugin.id) ?? 0) + 1);
    const rows = catalog.map((row) => {
      const item = row.plugin;
      const allowed =
        counts.get(item.id) === 1 &&
        item.source.type === "local" &&
        !!item.source.path &&
        item.installPolicy === "AVAILABLE" &&
        !item.installPolicySource &&
        (item.installed || !item.mustShowInstallationInterstitial) &&
        (item.availability === undefined || item.availability === "AVAILABLE");
      return {
        ...row,
        allowed,
        view: {
          id: row.id,
          identity: clean(item.id),
          name: clean(item.interface?.displayName || item.name),
          marketplace: clean(row.market),
          version: clean(item.localVersion ?? ""),
          excerpt: clean(item.interface?.shortDescription ?? ""),
          installed: item.installed,
          enabled: item.enabled,
          action:
            allowed && !scope
              ? item.installed
                ? ("uninstall" as const)
                : ("install" as const)
              : null,
        },
      };
    });
    if (generation !== native.state().generation) throw stale();
    return {
      generation,
      rows,
      partial: !!nativeList.marketplaceLoadErrors?.length,
    };
  }

  async function inspect(id: string) {
    const { generation, rows } = await readCatalog();
    const matches = rows.filter((item) => item.id === id);
    if (matches.length !== 1) throw stale();
    const row = matches[0];
    const params = { marketplacePath: row.path, pluginName: row.plugin.name };
    const raw = await native.call("plugin/read", params);
    const { plugin } = nativeResult("plugin/read", detail, raw);
    if (
      plugin.marketplaceName !== row.market ||
      plugin.marketplacePath !== row.path ||
      plugin.summary.id !== row.plugin.id ||
      (!scope && plugin.summary.installed !== row.plugin.installed) ||
      plugin.summary.installPolicy !== row.plugin.installPolicy ||
      plugin.summary.installPolicySource !== row.plugin.installPolicySource ||
      plugin.summary.mustShowInstallationInterstitial !==
        row.plugin.mustShowInstallationInterstitial ||
      plugin.summary.availability !== row.plugin.availability ||
      plugin.summary.source.type !== row.plugin.source.type ||
      plugin.summary.source.path !== row.plugin.source.path
    )
      throw stale();
    const file = await configFile(scope);
    const config = scope ? await projectConfig() : undefined;
    const configured = config
      ? pluginEnabled(documentOf(file.original), row.plugin.id)
      : null;
    const legalId = projectPluginId.test(row.plugin.id);
    const key = "plugins." + row.plugin.id;
    const origin =
      config &&
      (config.raw.origins[key + ".enabled"] ??
        config.raw.origins[key] ??
        config.raw.origins.plugins);
    const managed =
      !!origin &&
      (!["user", "project"].includes(origin.name?.type) ||
        (origin.name?.type === "project" &&
          origin.name.dotCodexFolder !== folder));
    const mutable = !!scope && row.allowed && legalId && !managed;
    if (
      scope &&
      (!row.plugin.source.path ||
        !(await inProject(row.plugin.source.path)) ||
        !(await inProject(row.path)))
    )
      throw stale();
    if (generation !== native.state().generation) throw stale();
    // In project mode reading details may materialize a configured package.
    // The cache's installed bit is not a version of its configuration.
    const manifest = scope
      ? {
          ...raw.plugin,
          summary: {
            ...raw.plugin.summary,
            installed: undefined,
            installedAt: undefined,
          },
        }
      : raw;
    const expected = hash(
      JSON.stringify([
        generation,
        file.version,
        row.id,
        mutable,
        config?.layer?.version,
        config?.raw.config.plugins?.[row.plugin.id],
        origin,
        manifest,
      ]),
    );
    return {
      generation,
      row,
      params,
      expected,
      fileVersion: file.version,
      file,
      view: {
        ...row.view,
        expected,
        ...(scope
          ? {
              installed: plugin.summary.installed,
              project: { configured, mutable },
            }
          : {}),
        description: clean(plugin.description || row.view.excerpt, 2000),
        skills: labels(plugin.skills.map(({ name }) => name)),
        apps: labels(plugin.apps.map(({ name }) => name)),
        services: labels(plugin.mcpServers),
        hooks: labels(plugin.hooks.map(({ eventName }) => eventName)),
      },
    };
  }

  if (a.op === "list") {
    const catalog = await readCatalog();
    checkSession();
    return {
      rows: catalog.rows.map((row) => row.view),
      partial: catalog.partial,
    };
  }
  if (a.op === "inspect") {
    const current = await inspect(a.id);
    checkSession();
    return current.view;
  }

  if (a.op === "configure") {
    return exclusiveConfig(async () => {
      const current = await inspect(a.id);
      if (!current.view.project?.mutable || current.expected !== a.expected)
        throw stale();
      const { row, file } = current;
      const next = projectPluginText(file.original, row.plugin.id, a.enabled);
      if (pluginEnabled(documentOf(next), row.plugin.id) !== a.enabled)
        throw stale();
      checkSession();
      const release = lockIdle();
      try {
        await file.commit(next, async () => {
          const verified = await projectConfig();
          if (native.state().generation !== current.generation) throw stale();
          const configEnabled = pluginEnabled(
            verified.raw.config,
            row.plugin.id,
          );
          if (a.enabled !== null && configEnabled !== a.enabled) throw stale();
          const status =
            verified.raw.origins["plugins." + row.plugin.id + ".enabled"]?.name;
          if (
            a.enabled === null
              ? status?.type === "project" && status.dotCodexFolder === folder
              : status?.type !== "project" || status.dotCodexFolder !== folder
          )
            throw stale();
          const after = await readCatalog();
          const effective = after.rows.find((plugin) => plugin.id === a.id);
          if (
            !effective ||
            (a.enabled !== null && effective.plugin.enabled !== a.enabled)
          )
            throw stale();
        });
        return { configured: a.enabled };
      } finally {
        release();
      }
    });
  }
  return exclusiveConfig(async () => {
    const current = await inspect(a.id);
    if (current.expected !== a.expected || current.row.view.action !== a.action)
      throw stale();
    if (catalogPending.get(native) === current.generation)
      throw catalogUncertain();
    checkSession();
    const release = lockIdle();
    const { row } = current;
    const installing = a.action === "install";
    let apps: string[] = [];
    let completedWrite = false;
    try {
      catalogPending.set(native, current.generation);
      if (installing) {
        const result = nativeResult(
          "plugin/install",
          installResult,
          await native.call("plugin/install", current.params),
        );
        apps = labels(result.appsNeedingAuth.map(({ name }) => name));
      } else {
        nativeResult(
          "plugin/uninstall",
          uninstallResult,
          await native.call("plugin/uninstall", { pluginId: row.plugin.id }),
        );
      }
      completedWrite = true;
      const verified = nativeResult(
        installing ? "plugin/installed" : "plugin/list",
        inventory,
        await native.call(
          installing ? "plugin/installed" : "plugin/list",
          installing ? { cwds: [] } : { cwds: [], marketplaceKinds: ["local"] },
        ),
      );
      const readback = installedAt(
        verified,
        row.market,
        row.path,
        row.plugin.id,
      );
      const file = await configFile();
      const plugins = documentOf(file.original).plugins as
        Record<string, unknown> | undefined;
      const configured = !!plugins && Object.hasOwn(plugins, row.plugin.id);
      if (
        current.generation !== native.state().generation ||
        (installing
          ? !readback?.installed || !readback.enabled || !configured
          : readback?.installed !== false || configured)
      )
        throw catalogUncertain();
      catalogPending.delete(native);
      return { installed: installing, apps };
    } catch (e) {
      if (
        !completedWrite &&
        e instanceof NativeRejection &&
        catalogPending.get(native) === current.generation
      ) {
        // Even a rejection can follow a partial write. Release the gate
        // only if the config and discovered installation are unchanged.
        const [file, fresh] = await Promise.all([
          configFile(),
          readCatalog(),
        ]).catch(() => [null, null] as const);
        const observed = fresh?.rows.find(
          (entry) => entry.id === row.id,
        )?.plugin;
        if (
          file?.version === current.fileVersion &&
          fresh?.generation === current.generation &&
          observed?.installed === row.plugin.installed &&
          observed.enabled === row.plugin.enabled &&
          observed.localVersion === row.plugin.localVersion
        ) {
          catalogPending.delete(native);
          throw new Problem("integration.pluginFailed");
        }
      }
      throw catalogUncertain();
    } finally {
      release();
    }
  });
}
