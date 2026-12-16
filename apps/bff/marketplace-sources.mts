import { constants } from "node:fs";
import { lstat, open, realpath } from "node:fs/promises";
import { isAbsolute, join, relative, resolve, sep } from "node:path";
import { z } from "zod";
import { configFile, documentOf, exclusiveConfig } from "./config-file.mts";
import { Problem, NativeRejection, type connectNative } from "./native.mts";
import { catalogPending, catalogUncertain } from "./plugin-catalog.mts";
import { resolveProject } from "./projects.mts";
import { hash, profile } from "./runtime.mts";

const token = z.string().regex(/^[a-f\d]{64}$/);
const marketplaceName = z.string().regex(/^[a-zA-Z\d_-]{1,100}$/);
export const marketSourceRequest = z.discriminatedUnion("op", [
  z.strictObject({ op: z.literal("read") }),
  z.strictObject({
    op: z.literal("add"),
    source: z.string().min(1).max(4096),
    expected: token.optional(),
  }),
  z.strictObject({
    op: z.literal("remove"),
    id: token,
    expected: token.optional(),
  }),
]);
const descriptor = z.object({
  name: marketplaceName,
  plugins: z
    .array(
      z.object({
        name: marketplaceName,
        source: z.object({
          source: z.literal("local"),
          path: z.string().max(4096),
        }),
      }),
    )
    .max(1000),
});
const localEntry = z.object({
  source_type: z.literal("local"),
  source: z.string(),
});
const listing = z.object({
  marketplaces: z.array(
    z.object({
      name: z.string(),
      path: z.string().nullish(),
      plugins: z.array(z.object({ id: z.string(), installed: z.boolean() })),
    }),
  ),
});
const changed = () => new Problem("市场来源或配置已变化，请重新预览");
const badSource = () => new Problem("请选择主目录内含本机插件清单的市场目录");
const inRoot = (root: string, path: string) => {
  const child = relative(root, path);
  return (
    !!child &&
    !isAbsolute(child) &&
    child !== ".." &&
    !child.startsWith(".." + sep)
  );
};

async function ownedDirectoryChain(root: string, path: string) {
  const child = relative(root, path);
  let cursor = root;
  for (const part of child.split(sep).filter(Boolean)) {
    cursor = join(cursor, part);
    const st = await lstat(cursor).catch(() => null);
    if (!st?.isDirectory() || st.uid !== process.getuid!() || st.mode & 0o022)
      throw badSource();
  }
}

async function ownedManifest(source: string) {
  if (
    !isAbsolute(source) ||
    resolve(source) !== source ||
    !inRoot(profile.homeDirectory, source) ||
    relative(profile.homeDirectory, source)
      .split(sep)
      .some((part) => part.startsWith("."))
  )
    throw badSource();
  const root = await resolveProject(source);
  const manifest = join(source, ".agents/plugins/marketplace.json");
  if (
    root.cwd !== source ||
    (await realpath(manifest).catch(() => null)) !== manifest
  )
    throw badSource();
  await ownedDirectoryChain(
    profile.homeDirectory,
    join(source, ".agents/plugins"),
  );
  const fd = await open(
    manifest,
    constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK,
  ).catch(() => {
    throw badSource();
  });
  try {
    const st = await fd.stat();
    if (
      !st.isFile() ||
      st.uid !== process.getuid!() ||
      st.mode & 0o022 ||
      st.size > 1024 * 1024
    )
      throw badSource();
    const bytes = Buffer.alloc(st.size + 1);
    const { bytesRead } = await fd.read(bytes, 0, bytes.length, 0);
    if (bytesRead !== st.size) throw changed();
    const raw = bytes.subarray(0, bytesRead).toString("utf8");
    let catalog: z.infer<typeof descriptor>;
    try {
      catalog = descriptor.parse(JSON.parse(raw));
    } catch {
      throw new Problem("本机市场清单无效，或包含非本机插件来源");
    }
    const names = new Set<string>();
    for (const item of catalog.plugins) {
      const path = resolve(source, item.source.path);
      if (
        names.has(item.name) ||
        !item.source.path.startsWith("./") ||
        !inRoot(source, path) ||
        (await realpath(path).catch(() => null)) !== path
      )
        throw new Problem("市场包含重复插件或目录外、链接、权限异常的插件来源");
      await ownedDirectoryChain(source, path);
      names.add(item.name);
    }
    return {
      source,
      manifest,
      catalog,
      fingerprint: hash(JSON.stringify([root, st.ino, raw])),
    };
  } finally {
    await fd.close();
  }
}

type Native = Awaited<ReturnType<typeof connectNative>>;
export async function marketplaceSources(
  native: Native,
  a: z.infer<typeof marketSourceRequest>,
  lock: () => () => void,
) {
  if (native.state().version !== "0.177.4")
    throw new Problem("当前 CLI 未验证插件市场功能");

  async function snapshot() {
    const generation = native.state().generation;
    const file = await configFile();
    const local = documentOf(file.original);
    const effective = await native.call("config/read", { includeLayers: true });
    const { marketplaces } = listing.parse(
      await native.call("plugin/list", {
        cwds: [],
        marketplaceKinds: ["local"],
      }),
    );
    const isUser = (name: any) =>
      name?.type === "user" && name.file === file.path && name.profile == null;
    const layer = Array.isArray(effective?.layers)
      ? effective.layers.find((row: any) => isUser(row?.name))
      : null;
    if (
      !effective?.config ||
      !effective.origins ||
      typeof layer?.version !== "string"
    )
      throw changed();
    const configured = effective.config.marketplaces ?? {};
    const refs = new Set([
      ...Object.keys(local.plugins ?? {}),
      ...Object.keys(effective.config.plugins ?? {}),
    ]);
    const rows = Object.entries(local.marketplaces ?? {}).flatMap(
      ([name, raw]) => {
        const entry = localEntry.safeParse(raw);
        if (!entry.success || !marketplaceName.safeParse(name).success)
          return [];
        const source = entry.data.source;
        const resolved = localEntry.safeParse(configured[name]);
        const scoped =
          effective.origins["marketplaces." + name + ".source"]?.name;
        const managed =
          !resolved.success ||
          resolved.data.source !== source ||
          !isUser(scoped);
        const inUse =
          [...refs].some((key) => key.endsWith("@" + name)) ||
          marketplaces.some(
            (m) => m.name === name && m.plugins.some((p) => p.installed),
          );
        return [
          {
            name,
            source,
            id: hash(JSON.stringify([name, source])),
            managed,
            inUse,
          },
        ];
      },
    );
    if (generation !== native.state().generation) throw changed();
    return {
      generation,
      file,
      configured,
      marketplaces,
      rows,
      version: hash(
        JSON.stringify([
          generation,
          file.version,
          layer.version,
          configured,
          rows,
        ]),
      ),
    };
  }

  async function plan() {
    const before = await snapshot();
    if (a.op === "read") return { rows: before.rows };
    if (a.op === "add") {
      const picked = await ownedManifest(a.source);
      if (
        Object.hasOwn(before.configured, picked.catalog.name) ||
        before.marketplaces.some(
          (entry) =>
            entry.name === picked.catalog.name ||
            entry.path === picked.manifest,
        )
      )
        throw new Problem("已有同名市场或此来源已登记");
      const info = {
        name: picked.catalog.name,
        source: picked.source,
        plugins: picked.catalog.plugins.map((plugin) => plugin.name),
      };
      return {
        ...info,
        expected: hash(
          JSON.stringify([before.version, a.op, picked.fingerprint]),
        ),
        before,
        manifest: picked.manifest,
      };
    }
    const row = before.rows.find((entry) => entry.id === a.id);
    if (!row || row.managed) throw changed();
    if (row.inUse) throw new Problem("请先卸载或清理引用此来源的用户插件");
    return {
      name: row.name,
      source: row.source,
      plugins: [],
      expected: hash(JSON.stringify([before.version, a.op, row.id])),
      before,
      manifest: undefined,
    };
  }

  if (a.op === "read" || !a.expected) {
    const view = await plan();
    if ("rows" in view) return view;
    return {
      name: view.name,
      source: view.source,
      plugins: view.plugins,
      expected: view.expected,
    };
  }
  return exclusiveConfig(async () => {
    const current = await plan();
    if (
      !("before" in current) ||
      current.expected !== a.expected ||
      !current.before
    )
      throw changed();
    const { before, name, source, manifest } = current;
    if (catalogPending.get(native) === before.generation)
      throw catalogUncertain();
    const release = lock();
    try {
      catalogPending.set(native, before.generation);
      if (a.op === "add") {
        const result = await native.call("marketplace/add", { source });
        if (
          result?.marketplaceName !== name ||
          result.installedRoot !== source ||
          result.alreadyAdded !== false
        )
          throw catalogUncertain();
      } else {
        const result = await native.call("marketplace/remove", {
          marketplaceName: name,
        });
        if (result?.marketplaceName !== name || result.installedRoot !== null)
          throw catalogUncertain();
      }
      const after = await snapshot();
      if (
        after.generation !== before.generation ||
        (a.op === "add"
          ? !after.rows.some(
              (row) =>
                row.name === name && row.source === source && !row.managed,
            ) ||
            !after.marketplaces.some(
              (market) => market.name === name && market.path === manifest,
            )
          : Object.hasOwn(after.configured, name) ||
            after.marketplaces.some((market) => market.name === name))
      )
        throw catalogUncertain();
      catalogPending.delete(native);
      return { changed: a.op, name };
    } catch (e) {
      if (e instanceof NativeRejection) {
        const fresh = await snapshot().catch(() => null);
        if (fresh?.version === before.version) {
          catalogPending.delete(native);
          throw new Problem("CLI 未完成市场来源变更");
        }
      }
      throw catalogUncertain();
    } finally {
      release();
    }
  });
}
