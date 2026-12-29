import { isUserLayer } from "./config-capabilities.mts";
import { constants } from "node:fs";
import { lstat, open, realpath } from "node:fs/promises";
import { isAbsolute, join, relative, resolve, sep } from "node:path";
import { z } from "zod";
import {
  configFile,
  readSettings,
  documentOf,
  exclusiveConfig,
} from "./config-file.mts";
import {
  Problem,
  NativeRejection,
  requireCapability,
  nativeResult,
  type connectNative,
} from "./native.mts";
import { catalogPending, catalogUncertain } from "./plugin-catalog.mts";
import { resolveProject } from "./projects.mts";
import { hash, home, profile } from "./runtime.mts";

const token = z.string().regex(/^[a-f\d]{64}$/);
const marketplaceName = z.string().regex(/^[a-zA-Z\d_-]{1,100}$/);
const gitRef = z
  .string()
  .max(250)
  .regex(/^[a-zA-Z0-9][a-zA-Z0-9._/-]*$/)
  .refine(
    (value) =>
      !value.includes("..") &&
      !value.endsWith("/") &&
      !value.endsWith(".") &&
      value
        .split("/")
        .every(
          (part) => !!part && !part.startsWith(".") && !part.endsWith(".lock"),
        ),
  );
const sparsePaths = z
  .array(
    z
      .string()
      .max(1024)
      .regex(/^[a-zA-Z0-9_.][a-zA-Z0-9_.-]*(?:\/[a-zA-Z0-9_.-]+)*$/)
      .refine((path) =>
        path
          .split("/")
          .every(
            (part) =>
              part !== "." && part !== ".." && part.toLowerCase() !== ".git",
          ),
      ),
  )
  .max(32);

function gitSource(value: string) {
  const source = value.trim();
  if (/^[A-Za-z\d_-][A-Za-z\d_.-]*\/[A-Za-z\d_-][A-Za-z\d_.-]*$/.test(source))
    return "https://github.com/" + source.replace(/\.git$/, "") + ".git";
  // Pass only explicit HTTP(S) URL syntax to native Git. No credentials,
  // remote-helper syntax, query/fragment, or opaque control characters.
  if (!/^https?:\/\/[A-Za-z0-9.:[\]-]+\/[A-Za-z0-9._~/-]+$/.test(source))
    return null;
  try {
    const url = new URL(source);
    if (
      source
        .split("/")
        .slice(3)
        .some((segment) => segment === "." || segment === "..")
    )
      return null;
    const normalized = url.href.replace(/\/+$/, "");
    return normalized.startsWith("https://github.com/") &&
      !normalized.endsWith(".git")
      ? normalized + ".git"
      : normalized;
  } catch {
    return null;
  }
}
export const marketSourceRequest = z.discriminatedUnion("op", [
  z.strictObject({ op: z.literal("read") }),
  z.strictObject({
    op: z.literal("add"),
    source: z.string().min(1).max(4096),
    expected: token.optional(),
  }),
  z.strictObject({
    op: z.literal("add-git"),
    source: z.string().min(1).max(2048),
    ref: gitRef.optional(),
    sparse: sparsePaths.optional(),
    expected: token.optional(),
  }),
  z.strictObject({
    op: z.literal("upgrade"),
    id: token,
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
const entrySchema = z.discriminatedUnion("source_type", [
  z.object({ source_type: z.literal("local"), source: z.string() }),
  z.object({
    source_type: z.literal("git"),
    source: z.string(),
    ref: gitRef.nullish(),
    sparse_paths: sparsePaths.nullish(),
  }),
]);
function sourceInfo(entry: z.infer<typeof entrySchema>) {
  return {
    kind: entry.source_type,
    source: entry.source,
    ref: entry.source_type === "git" ? (entry.ref ?? null) : null,
    sparse: entry.source_type === "git" ? (entry.sparse_paths ?? []) : [],
  };
}
const gitRoot = (name: string) => join(home, ".tmp/marketplaces", name);
const marketAtRoot = (path: string | null | undefined, root: string) =>
  path === join(root, ".agents/plugins/marketplace.json") ||
  path === join(root, ".claude-plugin/marketplace.json");
const listing = z.object({
  marketplaces: z.array(
    z.object({
      name: z.string(),
      path: z.string().nullish(),
      plugins: z.array(z.object({ id: z.string(), installed: z.boolean() })),
    }),
  ),
});
const changed = () => new Problem("integration.marketChanged");
const badSource = () => new Problem("integration.marketPath");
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
      throw new Problem("integration.marketManifest");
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
        throw new Problem("integration.marketContents");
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
  requireCapability(native, "marketplaceSources");

  async function snapshot() {
    const generation = native.state().generation;
    const file = await configFile();
    const local = documentOf(file.original);
    const effective = await readSettings(
      native,
      "marketplaceSources",
      file.path,
    );
    const { marketplaces } = nativeResult(
      "plugin/list",
      listing,
      await native.call("plugin/list", {
        cwds: [],
        marketplaceKinds: ["local"],
      }),
    );
    const { layer } = effective;
    if (layer.disabledReason) throw changed();
    const configured = effective.config.marketplaces ?? {};
    const refs = new Set([
      ...Object.keys(local.plugins ?? {}),
      ...Object.keys(effective.config.plugins ?? {}),
    ]);
    const rows = Object.entries(local.marketplaces ?? {}).flatMap(
      ([name, raw]) => {
        const entry = entrySchema.safeParse(raw);
        if (!entry.success || !marketplaceName.safeParse(name).success)
          return [];
        const info = sourceInfo(entry.data);
        if (info.kind === "git" && gitSource(info.source) !== info.source)
          return [];
        const resolved = entrySchema.safeParse(configured[name]);
        const scoped =
          effective.origins["marketplaces." + name + ".source"]?.name;
        const managed =
          !resolved.success ||
          JSON.stringify(sourceInfo(resolved.data)) !== JSON.stringify(info) ||
          !isUserLayer(scoped, file.path);
        const inUse =
          [...refs].some((key) => key.endsWith("@" + name)) ||
          marketplaces.some(
            (m) => m.name === name && m.plugins.some((p) => p.installed),
          );
        return [
          {
            name,
            ...info,
            id: hash(JSON.stringify([name, info])),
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
        throw new Problem("integration.marketExists");
      const info = {
        name: picked.catalog.name,
        source: picked.source,
        kind: "local" as const,
        ref: null,
        sparse: [],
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
    if (a.op === "add-git") {
      const source = gitSource(a.source);
      if (!source) throw new Problem("integration.marketAddress");
      const ref = a.ref ?? null;
      const sparse = a.sparse ?? [];
      if (
        before.rows.some(
          (row) =>
            row.kind === "git" &&
            row.source === source &&
            row.ref === ref &&
            JSON.stringify(row.sparse) === JSON.stringify(sparse),
        )
      )
        throw new Problem("integration.marketExists");
      return {
        name: null,
        kind: "git" as const,
        source,
        ref,
        sparse,
        plugins: [],
        expected: hash(
          JSON.stringify([before.version, a.op, source, ref, sparse]),
        ),
        before,
        manifest: undefined,
      };
    }
    const row = before.rows.find((entry) => entry.id === a.id);
    if (!row || row.managed || (a.op === "upgrade" && row.kind !== "git"))
      throw changed();
    if (a.op === "remove" && row.inUse)
      throw new Problem("integration.marketInUse");
    return {
      name: row.name,
      kind: row.kind,
      source: row.source,
      ref: row.ref,
      sparse: row.sparse,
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
      kind: view.kind,
      ref: view.ref,
      sparse: view.sparse,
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
    const { before, source, kind, ref, sparse, manifest } = current;
    let { name } = current;
    if (catalogPending.get(native) === before.generation)
      throw catalogUncertain();
    const release = lock();
    try {
      catalogPending.set(native, before.generation);
      let unchanged = false;
      if (a.op === "add" || a.op === "add-git") {
        const git = kind === "git";
        const result = nativeResult(
          "marketplace/add",
          z.object({
            marketplaceName,
            installedRoot: z.string(),
            alreadyAdded: z.boolean(),
          }),
          await native.call(
            "marketplace/add",
            git ? { source, refName: ref, sparsePaths: sparse } : { source },
          ),
        );
        if (git) name = result.marketplaceName;
        if (
          !name ||
          result.marketplaceName !== name ||
          result.installedRoot !== (git ? gitRoot(name) : source) ||
          result.alreadyAdded !== false ||
          Object.hasOwn(before.configured, name)
        )
          throw catalogUncertain();
      } else if (a.op === "upgrade" && name) {
        const result = nativeResult(
          "marketplace/upgrade",
          z.object({
            selectedMarketplaces: z.tuple([z.literal(name)]),
            upgradedRoots: z.array(z.literal(gitRoot(name))).max(1),
            errors: z.array(z.unknown()),
          }),
          await native.call("marketplace/upgrade", { marketplaceName: name }),
        );
        if (result.errors.length) {
          // A native error that leaves the selected config and catalog intact
          // is retryable. Never expose clone output containing remote URLs.
          const fresh = await snapshot();
          if (
            fresh.version === before.version &&
            JSON.stringify(fresh.marketplaces) ===
              JSON.stringify(before.marketplaces)
          ) {
            catalogPending.delete(native);
            throw new Problem("integration.marketUpgrade");
          }
          throw catalogUncertain();
        }
        unchanged = result.upgradedRoots.length === 0;
      } else if (a.op === "remove" && name) {
        const result = nativeResult(
          "marketplace/remove",
          z.object({ marketplaceName, installedRoot: z.string().nullable() }),
          await native.call("marketplace/remove", { marketplaceName: name }),
        );
        if (
          result.marketplaceName !== name ||
          !(
            result.installedRoot === null ||
            (kind === "git" && result.installedRoot === gitRoot(name))
          )
        )
          throw catalogUncertain();
        if (
          kind === "git" &&
          (await lstat(gitRoot(name)).then(
            () => true,
            (e) => {
              if (e.code === "ENOENT") return false;
              throw e;
            },
          ))
        )
          throw catalogUncertain();
      } else {
        throw catalogUncertain();
      }
      const after = await snapshot();
      if (
        !name ||
        after.generation !== before.generation ||
        (a.op === "remove"
          ? Object.hasOwn(after.configured, name) ||
            after.marketplaces.some((market) => market.name === name)
          : !after.rows.some(
              (row) =>
                row.name === name &&
                row.source === source &&
                row.kind === kind &&
                row.ref === ref &&
                JSON.stringify(row.sparse) === JSON.stringify(sparse) &&
                !row.managed,
            ) ||
            !after.marketplaces.some(
              (market) =>
                market.name === name &&
                (kind === "git"
                  ? marketAtRoot(market.path, gitRoot(name!))
                  : market.path === manifest),
            ))
      )
        throw catalogUncertain();
      catalogPending.delete(native);
      return { changed: a.op, name, unchanged };
    } catch (e) {
      if (e instanceof Problem && e.issue.code === "integration.marketUpgrade")
        throw e;
      if (e instanceof NativeRejection) {
        const fresh = await snapshot().catch(() => null);
        if (fresh?.version === before.version) {
          catalogPending.delete(native);
          throw new Problem("integration.marketFailed");
        }
      }
      throw catalogUncertain();
    } finally {
      release();
    }
  });
}
