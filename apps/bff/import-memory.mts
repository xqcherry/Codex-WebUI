import {
  lstat,
  mkdir,
  mkdtemp,
  readFile,
  readdir,
  realpath,
  writeFile,
  type FileHandle,
} from "node:fs/promises";
import { basename, dirname, isAbsolute, join } from "node:path";
import { z } from "zod";
import { configFile, exclusiveConfig } from "./config-file.mts";
import { withImportNative } from "./import-native.mts";
import {
  withUserImportSource,
  withUserImportTarget,
  withUserMemoryPath,
} from "./import-user-paths.mts";
import { Problem, type connectNative } from "./native.mts";
import { authorized } from "./projects.mts";
import { hash, home, secret } from "./runtime.mts";

const cwd = z.string().min(1).max(4096);
const key = z.string().regex(/^[A-Za-z0-9_-]{1,200}$/);
const expected = z.string().regex(/^[a-f0-9]{64}$/);
export const memoryImportRequest = z.discriminatedUnion("op", [
  z.strictObject({ op: z.literal("scan"), cwd }),
  z.strictObject({ op: z.literal("preview"), cwd, key }),
  z.strictObject({ op: z.literal("apply"), cwd, key, expected }),
]);

type Native = Awaited<ReturnType<typeof connectNative>>;
type FileData = { path: string; bytes: Buffer };
type Source = { key: string; transcript: FileData; files: FileData[] };
type Reader = typeof withUserImportSource;
const fdPath = (fd: FileHandle) => "/proc/self/fd/" + fd.fd;
const sourceRoot = ".claude/projects";
const extension = "extensions/external_agent_import";
const resource = extension + "/resources";
const namespaces = ["memories_v2", "memories"] as const;
const planSalt = secret();
const changed = () => new Problem("记忆来源或目标已变化，请重新扫描和预览");
const invalid = () => new Problem("原生 CLI 未确认当前项目的记忆资源");
const uncertain = () => new Problem("原生记忆迁移结果待核对，请刷新迁移清单");
const limit = () => new Problem("记忆来源或目标超出读取上限");
const none = (e: unknown) =>
  (e as NodeJS.ErrnoException)?.code === "ENOENT" ||
  (e instanceof Problem && e.message === "文件或目录不存在");
const optional = <T,>(run: Promise<T>) =>
  run.catch((e) => {
    if (none(e)) return undefined;
    throw e;
  });
const manifest = (files: FileData[]) =>
  files.map(({ path, bytes }) => [path, hash(bytes.toString("base64"))]);

async function bytes(fd: FileHandle, max: number) {
  const before = await fd.stat({ bigint: true });
  if (before.size > BigInt(max)) throw limit();
  const buffer = Buffer.alloc(Number(before.size));
  const { bytesRead } = await fd.read(buffer, 0, buffer.length, 0);
  if (
    bytesRead !== buffer.length ||
    (await fd.stat({ bigint: true })).ctimeNs !== before.ctimeNs
  )
    throw changed();
  return buffer;
}
async function tree(read: Reader, root: string, markdownOnly: boolean) {
  const result: FileData[] = [];
  let count = 0;
  let total = 0;
  async function walk(parts: string[]) {
    if (parts.length > 10) throw limit();
    const entries = await read([root, ...parts].join("/"), "list", (fd) =>
      readdir(fdPath(fd), { withFileTypes: true }),
    );
    for (const entry of entries.sort((a, b) => a.name.localeCompare(b.name))) {
      if (++count > 256) throw limit();
      const path = [...parts, entry.name];
      if (entry.isDirectory()) await walk(path);
      else if (entry.isFile() && (!markdownOnly || /\.md$/i.test(entry.name))) {
        const data = await read([root, ...path].join("/"), "preview", (fd) =>
          bytes(fd, 2 * 1024 * 1024),
        );
        if ((total += data.length) > 8 * 1024 * 1024) throw limit();
        result.push({ path: path.join("/"), bytes: data });
      } else if (!markdownOnly) throw invalid();
    }
  }
  await walk([]);
  return result.sort((a, b) => a.path.localeCompare(b.path));
}

// A hint only. The real importer must independently produce scope.json
// matching the authorized project before any write to the real profile.
function sessionHint(buffer: Buffer) {
  let hint: string | undefined;
  let hasMessage = false;
  for (const line of buffer.toString("utf8").split("\n")) {
    let row;
    try {
      row = JSON.parse(line);
    } catch {
      continue;
    }
    if (!row || typeof row !== "object") continue;
    if (
      row.type === "continued-in" &&
      typeof row.continuedInSessionId === "string" &&
      row.continuedInSessionId.trim()
    )
      return undefined;
    if (hint === undefined && typeof row.cwd === "string") hint = row.cwd;
    const { content } = row.message ?? {};
    if (
      (row.type === "user" || row.type === "assistant") &&
      (typeof content === "string" || Array.isArray(content)) &&
      (typeof row.timestamp === "string" ||
        typeof row.timestamp_ms === "number")
    )
      hasMessage = true;
  }
  return hasMessage && hint && isAbsolute(hint) ? hint : undefined;
}

async function findSource(
  project: string,
  id: string,
): Promise<Source | undefined> {
  const base = sourceRoot + "/" + id;
  const hasMemory = await optional(
    withUserImportSource(base + "/memory", "list", async () => true),
  );
  if (!hasMemory) return undefined;
  const listed = await withUserImportSource(base, "list", async (fd) => {
    const list = await readdir(fdPath(fd), { withFileTypes: true });
    if (list.length > 1024) throw limit();
    return Promise.all(
      list
        .filter((entry) => entry.isFile() && entry.name.endsWith(".jsonl"))
        .map(async (entry) => ({
          name: entry.name,
          mtime: (await lstat(join(fdPath(fd), entry.name), { bigint: true }))
            .mtimeNs,
        })),
    );
  });
  listed.sort((a, b) =>
    a.mtime > b.mtime
      ? -1
      : a.mtime < b.mtime
        ? 1
        : b.name.localeCompare(a.name),
  );
  for (const { name } of listed.slice(0, 24)) {
    const transcript = await withUserImportSource(
      base + "/" + name,
      "preview",
      (fd) => bytes(fd, 16 * 1024 * 1024),
    );
    const hint = sessionHint(transcript);
    if (!hint) continue;
    const scope = await realpath(hint).catch(() => null);
    if (!scope) continue;
    if (scope !== project) return undefined;
    const files = await tree(withUserImportSource, base + "/memory", true);
    return files.length
      ? { key: id, transcript: { path: name, bytes: transcript }, files }
      : undefined;
  }
}

async function writeFiles(root: string, files: FileData[]) {
  for (const f of files) {
    const path = join(root, f.path);
    await mkdir(dirname(path), { mode: 0o700, recursive: true });
    await writeFile(path, f.bytes, { mode: 0o600, flag: "wx" });
  }
}
const parsedScope = (data: Buffer) =>
  z.object({ cwd: z.string() }).parse(JSON.parse(data.toString("utf8"))).cwd;
function expectedFiles(
  files: FileData[],
  readback: FileData[],
  project: string,
) {
  const scope = readback.find((f) => f.path === "scope.json");
  return (
    !!scope &&
    parsedScope(scope.bytes) === project &&
    JSON.stringify(manifest(files)) ===
      JSON.stringify(manifest(readback.filter((f) => f !== scope)))
  );
}

async function nativeImport(
  project: string,
  snapshot: Source,
  mode: "preview" | "apply",
  recheck?: () => Promise<void>,
) {
  return withImportNative(
    "claude-code",
    async (_root, cli) => {
      const base = join(cli.home, sourceRoot, snapshot.key);
      await writeFiles(base, [
        snapshot.transcript,
        ...snapshot.files.map((f) => ({ ...f, path: "memory/" + f.path })),
      ]);
      await recheck?.();
      const result = await cli.convert([
        {
          itemType: "MEMORY",
          description: "Import project memory",
          details: { memory: [snapshot.key] },
        },
      ]);
      const report = result.itemTypeResults[0];
      if (
        result.itemTypeResults.length !== 1 ||
        report.itemType !== "MEMORY" ||
        report.failures.length ||
        report.successes.length !== 1 ||
        report.successes[0].source !== snapshot.key ||
        report.successes[0].cwd ||
        report.successes[0].target !==
          join(cli.configHome, "memories_v2", resource)
      )
        throw mode === "preview" ? invalid() : uncertain();
      const target = join(
        cli.configHome,
        "memories_v2",
        resource,
        snapshot.key,
      );
      if (parsedScope(await readFile(join(target, "scope.json"))) !== project)
        throw mode === "preview" ? invalid() : uncertain();
      for (const f of snapshot.files)
        if (!(await readFile(join(target, f.path))).equals(f.bytes))
          throw mode === "preview" ? invalid() : uncertain();
      return {
        importId: result.importId,
        instructions: await readFile(
          join(cli.configHome, "memories_v2", extension, "instructions.md"),
        ),
      };
    },
    mode,
  );
}

async function destinations(project: string, snapshot: Source) {
  return Promise.all(
    namespaces.map(async (namespace) => {
      const base = namespace + "/" + resource + "/" + snapshot.key;
      // Confirm existing native workspaces do not redirect git or resources.
      const available = await optional(
        withUserMemoryPath(namespace, "list", async (fd) => {
          const git = await optional(lstat(join(fdPath(fd), ".git")));
          if (git && !git.isDirectory()) throw invalid();
          return true;
        }),
      );
      const prior = await optional(tree(withUserMemoryPath, base, false));
      const instructions = await optional(
        withUserMemoryPath(
          namespace + "/" + extension + "/instructions.md",
          "preview",
          (fd) => bytes(fd, 128 * 1024),
        ),
      );
      if (prior) {
        const scope = prior.find((f) => f.path === "scope.json");
        if (!scope || parsedScope(scope.bytes) !== project)
          throw new Problem("现有记忆资源不属于此项目，已保留目标");
      }
      return { base, prior, instructions, available: !!available };
    }),
  );
}
type Destinations = Awaited<ReturnType<typeof destinations>>;
const state = (rows: Destinations) =>
  rows.map((r) => [
    r.base,
    r.available,
    r.prior ? manifest(r.prior) : null,
    r.instructions === undefined
      ? null
      : hash(r.instructions.toString("base64")),
  ]);

async function backup(rows: Destinations) {
  if (!rows.some((r) => r.prior)) return undefined;
  return withUserImportTarget("instruction", false, async (fd) => {
    const saved = await mkdtemp(join(fdPath(fd), ".webui-memory-backup-"));
    for (const row of rows)
      if (row.prior) await writeFiles(join(saved, row.base), row.prior);
    return join(home, basename(saved));
  });
}

async function checkCapability(native: Native) {
  if (!native.state().projectImport)
    throw new Problem("当前 CLI 不支持项目记忆迁移");
  const { requirements } = await native.call("configRequirements/read", {});
  if (requirements?.featureRequirements?.external_agent_memory_import === false)
    throw new Problem("当前 Codex 配置已停用原生记忆迁移");
}

export async function memoryImport(
  native: Native,
  a: z.infer<typeof memoryImportRequest>,
  lock: () => () => void,
) {
  const project = await authorized(a.cwd);
  await checkCapability(native);
  if (a.op === "scan") {
    const entries = await optional(
      withUserImportSource(sourceRoot, "list", (fd) =>
        readdir(fdPath(fd), { withFileTypes: true }),
      ),
    );
    if ((entries?.length ?? 0) > 256) throw limit();
    const rows: { key: string; count: number }[] = [];
    let incomplete = false;
    for (const entry of entries ?? []) {
      if (!entry.isDirectory() || !key.safeParse(entry.name).success) continue;
      const source = await findSource(project, entry.name).catch(() => {
        incomplete = true;
        return undefined;
      });
      if (source) rows.push({ key: source.key, count: source.files.length });
    }
    return {
      rows: rows.sort((a, b) => a.key.localeCompare(b.key)),
      incomplete,
    };
  }

  const source = await findSource(project, a.key);
  if (!source) throw changed();
  const before = await destinations(project, source);
  const generation = native.state().generation;
  const config = (await configFile()).version;
  const sourceVersion = hash(
    JSON.stringify(manifest([source.transcript, ...source.files])),
  );
  const keyFor = (found: Source, targets: Destinations) =>
    hash(
      JSON.stringify([
        planSalt,
        project,
        config,
        generation,
        found.key,
        sourceVersion,
        state(targets),
      ]),
    );
  const proof = keyFor(source, before);
  if (a.op === "apply" && a.expected !== proof) throw changed();

  const preview = await nativeImport(project, source, "preview");
  if (
    before.some(
      (r) => r.instructions && !r.instructions.equals(preview.instructions),
    )
  )
    throw new Problem("现有记忆扩展说明与原生模板不符，已保留原件");
  if (a.op === "preview")
    return {
      expected: proof,
      cwd: project,
      target: join(home, namespaces[0], resource, source.key),
      files: source.files.map((f) => ({ path: f.path, size: f.bytes.length })),
      replacing: before.some((r) => r.prior),
      removed: [
        ...new Set(before.flatMap((r) => r.prior ?? []).map((f) => f.path)),
      ].filter(
        (path) =>
          path !== "scope.json" && !source.files.some((f) => f.path === path),
      ),
    };

  return exclusiveConfig(async () => {
    const release = lock();
    let saved: string | undefined;
    try {
      const recheck = async () => {
        await authorized(project);
        await checkCapability(native);
        const current = await findSource(project, a.key);
        if (
          !current ||
          hash(
            JSON.stringify(manifest([current.transcript, ...current.files])),
          ) !== sourceVersion ||
          keyFor(current, await destinations(project, current)) !== proof ||
          native.state().generation !== generation ||
          (await configFile()).version !== config
        )
          throw changed();
      };
      await recheck();
      saved = await backup(before);
      const result = await nativeImport(project, source, "apply", recheck);
      const readback = await destinations(project, source);
      if (
        native.state().generation !== generation ||
        !readback[0].prior ||
        !readback.every(
          (r) =>
            !r.available ||
            (!!r.prior && expectedFiles(source.files, r.prior, project)),
        )
      )
        throw uncertain();
      const histories = await native.call(
        "externalAgentConfig/import/readHistories",
        {},
      );
      if (
        !Array.isArray(histories?.data) ||
        !histories.data.some(
          (row: any) =>
            row.importId === result.importId &&
            row.successes?.some(
              (s: any) => s.itemType === "MEMORY" && s.source === source.key,
            ),
        )
      )
        throw uncertain();
      return {
        imported: true,
        key: source.key,
        count: source.files.length,
        backup: saved,
      };
    } catch (e) {
      if (saved)
        throw new Problem(
          (e instanceof Problem ? e.message : uncertain().message) +
            " · " +
            saved,
        );
      throw e;
    } finally {
      release();
    }
  });
}
