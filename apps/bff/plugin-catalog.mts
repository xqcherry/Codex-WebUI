import { z } from "zod";
import { configFile, documentOf, exclusiveConfig } from "./config-file.mts";
import { NativeRejection, Problem, type connectNative } from "./native.mts";
import { hash } from "./runtime.mts";

const token = z.string().regex(/^[a-f\d]{64}$/);
const mutation = z.enum(["install", "uninstall"]);
export const catalogRequest = z.discriminatedUnion("op", [
  z.strictObject({ op: z.literal("list") }),
  z.strictObject({ op: z.literal("inspect"), id: token }),
  z.strictObject({
    op: z.literal("change"),
    id: token,
    action: mutation,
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
const unresolved = new WeakMap<Native, number>();
const stale = () => new Problem("插件目录或配置已变化，请重新查看插件详情");
const uncertain = () =>
  new Problem("插件操作结果待核对，请刷新已安装状态；重连前不会重复提交");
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
  if (native.state().version !== "0.177.4")
    throw new Problem("当前 CLI 未验证插件市场功能");
  // The user catalog is separate from repository marketplaces and online
  // directories. Browser requests cannot supply a marketplace source/path.
  async function readCatalog() {
    const generation = native.state().generation;
    const nativeList = inventory.parse(
      await native.call("plugin/list", {
        cwds: [],
        marketplaceKinds: ["local"],
      }),
    );
    const catalog = nativeList.marketplaces.flatMap((market) =>
      market.path
        ? market.plugins.map((plugin) => ({
            market: market.name,
            path: market.path!,
            plugin,
            id: hash(JSON.stringify([market.name, market.path, plugin.id])),
          }))
        : [],
    );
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
        view: {
          id: row.id,
          identity: clean(item.id),
          name: clean(item.interface?.displayName || item.name),
          marketplace: clean(row.market),
          version: clean(item.localVersion ?? ""),
          excerpt: clean(item.interface?.shortDescription ?? ""),
          installed: item.installed,
          enabled: item.enabled,
          action: allowed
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
    const { plugin } = detail.parse(raw);
    if (
      plugin.marketplaceName !== row.market ||
      plugin.marketplacePath !== row.path ||
      plugin.summary.id !== row.plugin.id ||
      plugin.summary.installed !== row.plugin.installed ||
      plugin.summary.installPolicy !== row.plugin.installPolicy ||
      plugin.summary.installPolicySource !== row.plugin.installPolicySource ||
      plugin.summary.mustShowInstallationInterstitial !==
        row.plugin.mustShowInstallationInterstitial ||
      plugin.summary.availability !== row.plugin.availability ||
      plugin.summary.source.type !== row.plugin.source.type ||
      plugin.summary.source.path !== row.plugin.source.path
    )
      throw stale();
    const file = await configFile();
    if (generation !== native.state().generation) throw stale();
    const expected = hash(
      JSON.stringify([generation, file.version, row.id, row.plugin, raw]),
    );
    return {
      generation,
      row,
      params,
      expected,
      fileVersion: file.version,
      view: {
        ...row.view,
        expected,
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

  return exclusiveConfig(async () => {
    const current = await inspect(a.id);
    if (current.expected !== a.expected || current.row.view.action !== a.action)
      throw stale();
    if (unresolved.get(native) === current.generation) throw uncertain();
    checkSession();
    const release = lockIdle();
    const { row } = current;
    const installing = a.action === "install";
    let apps: string[] = [];
    let completedWrite = false;
    try {
      unresolved.set(native, current.generation);
      if (installing) {
        const result = installResult.parse(
          await native.call("plugin/install", current.params),
        );
        apps = labels(result.appsNeedingAuth.map(({ name }) => name));
      } else {
        uninstallResult.parse(
          await native.call("plugin/uninstall", { pluginId: row.plugin.id }),
        );
      }
      completedWrite = true;
      const verified = inventory.parse(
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
        throw uncertain();
      unresolved.delete(native);
      return { installed: installing, apps };
    } catch (e) {
      if (
        !completedWrite &&
        e instanceof NativeRejection &&
        unresolved.get(native) === current.generation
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
          unresolved.delete(native);
          throw new Problem("CLI 未完成插件操作，请核对插件来源和安装状态");
        }
      }
      throw uncertain();
    } finally {
      release();
    }
  });
}
