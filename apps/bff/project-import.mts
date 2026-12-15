import { spawn } from "node:child_process";
import {
  lstat,
  mkdir,
  mkdtemp,
  readFile,
  readdir,
  realpath,
  rm,
  writeFile,
} from "node:fs/promises";
import type { FileHandle } from "node:fs/promises";
import { basename, dirname, join } from "node:path";
import { z } from "zod";
import { authorized } from "./projects.mts";
import { Problem } from "./native.mts";
import { withHandle } from "./files.mts";
import { skillBundle } from "./skill-manager.mts";
import { configFile, exclusiveConfig } from "./config-file.mts";
import { withImportNative } from "./import-native.mts";
import { hash } from "./runtime.mts";

const source = z.enum(["claude-code", "cursor"]);
type Source = z.infer<typeof source>;
const key = z
  .string()
  .regex(/^(?:instructions|skill:[a-z0-9][a-z0-9-]{0,63})$/);
const scope = { cwd: z.string().min(1).max(4096), source };
const selection = { ...scope, keys: z.array(key).min(1).max(8) };
export const projectImportRequest = z.discriminatedUnion("op", [
  z.strictObject({ ...scope, op: z.literal("scan") }),
  z.strictObject({ ...selection, op: z.literal("preview") }),
  z.strictObject({
    ...selection,
    op: z.literal("apply"),
    expected: z.string().regex(/^[a-f0-9]{64}$/),
  }),
]);
const settings = {
  "claude-code": {
    dir: ".claude",
    instructions: ["CLAUDE.md", ".claude/CLAUDE.md"],
  },
  cursor: { dir: ".cursor", instructions: [".cursorrules"] },
} as const;
const destination = ".agents/skills";
const name = /^[a-z0-9][a-z0-9-]{0,63}$/;
const maxFile = 1024 * 1024;
const fdPath = (fd: FileHandle) => "/proc/self/fd/" + fd.fd;
const absent = (e: unknown) => (e as NodeJS.ErrnoException)?.code === "ENOENT";
const changed = () => new Problem("迁移来源或目标已变化，请重新扫描和预览");

async function optional<T>(
  cwd: string,
  path: string,
  mode: "preview" | "list",
  run: (fd: FileHandle) => Promise<T>,
) {
  return withHandle(cwd, path, mode, run).catch((e) => {
    if (e instanceof Problem && e.message === "文件或目录不存在")
      return undefined;
    throw e;
  });
}
const subpath = (rel: string) => (dirname(rel) === "." ? "" : dirname(rel));
async function exists(cwd: string, rel: string) {
  return !!(await optional(cwd, subpath(rel), "list", (fd) =>
    lstat(join(fdPath(fd), basename(rel))).then(
      () => true,
      (e) => {
        if (absent(e)) return false;
        throw e;
      },
    ),
  ));
}
async function readInstruction(cwd: string, rel: string) {
  return optional(cwd, rel, "preview", async (fd) => {
    const before = await fd.stat({ bigint: true });
    if (before.size > BigInt(maxFile))
      throw new Problem("迁移指令文件超过 1 MiB");
    const buf = Buffer.alloc(Number(before.size));
    const { bytesRead } = await fd.read(buf, 0, buf.length, 0);
    if (
      bytesRead !== buf.length ||
      before.ctimeNs !== (await fd.stat({ bigint: true })).ctimeNs
    )
      throw changed();
    try {
      return new TextDecoder("utf-8", { fatal: true }).decode(buf);
    } catch {
      throw new Problem("迁移指令须为 UTF-8 文本");
    }
  });
}

type Candidate = {
  key: string;
  sourcePath: string;
  target: string;
  conflict: boolean;
};
type Assets = { path: string; mode: number; data: Buffer }[];
type Selected = Candidate & { input: Assets; digest: string };

async function candidates(cwd: string, origin: Source): Promise<Candidate[]> {
  const cfg = settings[origin];
  const rows: Candidate[] = [];
  for (const path of cfg.instructions) {
    if (!(await readInstruction(cwd, path))?.trim()) continue;
    rows.push({
      key: "instructions",
      sourcePath: path,
      target: "AGENTS.md",
      conflict:
        (await exists(cwd, "AGENTS.md")) ||
        (await exists(cwd, "AGENTS.override.md")),
    });
    break;
  }
  const skills = cfg.dir + "/skills";
  const folders = await optional(cwd, skills, "list", (fd) =>
    readdir(fdPath(fd), { withFileTypes: true }),
  );
  if ((folders?.length ?? 0) > 128)
    throw new Problem("来源技能目录超过 128 项");
  for (const row of folders?.sort((a, b) => a.name.localeCompare(b.name)) ??
    []) {
    if (!row.isDirectory() || !name.test(row.name)) continue;
    const path = skills + "/" + row.name;
    // Never follow a symlink for the skill manifest, even during discovery.
    if (!(await optional(cwd, path + "/SKILL.md", "preview", async () => true)))
      continue;
    const target = destination + "/" + row.name;
    rows.push({
      key: "skill:" + row.name,
      sourcePath: path,
      target,
      conflict: await exists(cwd, target),
    });
  }
  return rows;
}

const detected = z.object({
  items: z
    .array(
      z.object({
        cwd: z.string().nullish(),
        itemType: z.string(),
        description: z.string(),
        details: z
          .object({
            skills: z.array(z.object({ name: z.string() })).default([]),
          })
          .nullable()
          .optional(),
      }),
    )
    .max(32),
});
async function scan(cwd: string, origin: Source) {
  const list = await candidates(cwd, origin);
  if (!list.length) return { rows: [] };
  return withImportNative(origin, async (project, cli) => {
    // Detection counts folders and instruction presence. Full source bytes are
    // sent only for the selected conversion in prepare().
    for (const item of list) {
      const target = join(project, item.sourcePath);
      if (item.key === "instructions") {
        await mkdir(dirname(target), { recursive: true });
        await writeFile(target, "# Project import discovery\n");
      } else await mkdir(target, { recursive: true });
    }
    const data = detected.safeParse(await cli.detect());
    if (!data.success || data.data.items.some((i) => i.cwd !== project))
      throw new Problem("CLI 未确认当前项目的迁移清单");
    const instructions = data.data.items.some(
      (i) => i.itemType === "AGENTS_MD",
    );
    const skillNames = new Set(
      data.data.items.flatMap((i) =>
        i.itemType === "SKILLS"
          ? (i.details?.skills.map((m) => m.name) ?? [])
          : [],
      ),
    );
    if (
      list.some((row) =>
        row.key === "instructions"
          ? !instructions
          : !skillNames.has(row.key.slice(6)),
      )
    )
      throw new Problem("CLI 未确认当前项目的迁移清单");
    return { rows: list };
  });
}

async function saveFiles(root: string, assets: Assets) {
  for (const asset of assets) {
    const target = join(root, asset.path);
    await mkdir(dirname(target), { recursive: true, mode: 0o700 });
    await writeFile(target, asset.data, { mode: asset.mode, flag: "wx" });
  }
}
type Prepared = { row: Selected; output: Assets; markdown: string };
function decode(data: Buffer) {
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(data);
  } catch {
    throw new Problem("CLI 未生成有效的迁移文件");
  }
}
async function prepare(cwd: string, origin: Source, keys: string[]) {
  if (new Set(keys).size !== keys.length) throw new Problem("迁移项重复");
  const available = await candidates(cwd, origin);
  const selected: Selected[] = [];
  let total = 0;
  for (const key of keys.sort()) {
    const row = available.find((r) => r.key === key);
    if (!row || row.conflict) throw changed();
    if (key === "instructions") {
      const text = await readInstruction(cwd, row.sourcePath);
      if (!text?.trim()) throw changed();
      const data = Buffer.from(text);
      selected.push({
        ...row,
        input: [{ path: row.sourcePath, data, mode: 0o600 }],
        digest: hash(text),
      });
    } else {
      const bundle = await skillBundle(cwd, row.sourcePath);
      total += bundle.files.reduce((n, f) => n + f.data.length, 0);
      if (total > 32 * 1024 * 1024)
        throw new Problem("单次迁移技能合计上限为 32 MiB");
      selected.push({
        ...row,
        input: bundle.files.map((f) => ({
          ...f,
          path: row.sourcePath + "/" + f.path,
        })),
        digest: bundle.digest,
      });
    }
  }

  const ready = await withImportNative(origin, async (project, cli) => {
    await saveFiles(
      project,
      selected.flatMap((r) => r.input),
    );
    const found = detected.safeParse(await cli.detect());
    if (
      !found.success ||
      found.data.items.some((i) => i.cwd !== project) ||
      found.data.items.some(
        (i) => !["AGENTS_MD", "SKILLS"].includes(i.itemType),
      )
    )
      throw new Problem("CLI 未确认当前项目的迁移清单");
    const kinds = new Set<string>(
      selected.map((r) => (r.key === "instructions" ? "AGENTS_MD" : "SKILLS")),
    );
    if (
      found.data.items.length !== kinds.size ||
      found.data.items.some((i) => !kinds.has(i.itemType))
    )
      throw new Problem("CLI 未确认当前项目的迁移清单");
    const report = await cli.convert(found.data.items);
    if (
      report.itemTypeResults.some(
        (r) => r.failures.length || !kinds.has(r.itemType),
      )
    )
      throw new Problem("CLI 未生成有效的迁移文件");
    const results: Prepared[] = [];
    for (const row of selected) {
      const kind = row.key === "instructions" ? "AGENTS_MD" : "SKILLS";
      const target = join(project, row.target);
      const reported = kind === "AGENTS_MD" ? target : row.key.slice(6);
      if (
        !report.itemTypeResults.some(
          (r) =>
            r.itemType === kind &&
            r.successes.some((m) => m.cwd === project && m.target === reported),
        )
      )
        throw new Problem("CLI 未生成有效的迁移文件");
      if (kind === "AGENTS_MD") {
        const data = await readFile(target);
        if (!data.length || data.length > maxFile)
          throw new Problem("CLI 未生成有效的迁移文件");
        results.push({
          row,
          output: [{ path: "AGENTS.md", mode: 0o600, data }],
          markdown: decode(data),
        });
      } else {
        const output: Assets = [];
        for (const f of row.input) {
          const path = f.path.slice(row.sourcePath.length + 1);
          const location = join(target, path);
          const st = await lstat(location);
          if (!st.isFile() || st.nlink !== 1 || st.size > 4 * maxFile)
            throw new Problem("CLI 未生成有效的迁移文件");
          output.push({ path, mode: f.mode, data: await readFile(location) });
        }
        results.push({
          row,
          output,
          markdown: decode(output.find((f) => f.path === "SKILL.md")!.data),
        });
      }
    }
    return results;
  });
  const expected = hash(
    JSON.stringify([
      cwd,
      origin,
      ready.map(({ row, output }) => [
        row.key,
        row.sourcePath,
        row.target,
        row.digest,
        output.map(({ path, mode, data }) => [
          path,
          mode,
          hash(data.toString("base64")),
        ]),
      ]),
    ]),
  );
  return { ready, expected };
}

async function ensure(cwd: string, parent: string, component: string) {
  await withHandle(cwd, parent, "list", async (fd) => {
    const dir = join(fdPath(fd), component);
    await mkdir(dir, { mode: 0o700 }).catch((e) => {
      if (e.code !== "EEXIST") throw e;
    });
  });
}
const publishDir = `import ctypes, os, sys
rename = ctypes.CDLL(None, use_errno=True).renameat2
if rename(3, os.fsencode(sys.argv[1]), 3, os.fsencode(sys.argv[2]), 1):
    raise SystemExit(2 if ctypes.get_errno() == 17 else 1)`;
async function publishSkill(cwd: string, result: Prepared) {
  await ensure(cwd, "", ".agents");
  await ensure(cwd, ".agents", "skills");
  await withHandle(cwd, destination, "list", async (fd) => {
    const base = fdPath(fd);
    if ((await realpath(base)) !== join(cwd, destination)) throw changed();
    const tmp = await mkdtemp(join(base, ".webui-import-"));
    try {
      await saveFiles(tmp, result.output);
      await authorized(cwd);
      if ((await realpath(base)) !== join(cwd, destination)) throw changed();
      // Linux RENAME_NOREPLACE relative to the checked directory descriptor.
      const code = await new Promise<number | null>((resolve, reject) => {
        const child = spawn(
          "/usr/bin/python3",
          [
            "-I",
            "-S",
            "-c",
            publishDir,
            basename(tmp),
            basename(result.row.target),
          ],
          {
            stdio: ["ignore", "ignore", "ignore", fd.fd],
          },
        );
        child.once("error", reject);
        child.once("exit", resolve);
      });
      if (code === 2) throw changed();
      if (code !== 0) throw new Problem("无法安全创建项目技能目录");
    } finally {
      await rm(tmp, { recursive: true, force: true });
    }
  });
}

export async function projectImport(
  a: z.infer<typeof projectImportRequest>,
  beforePublish?: () => void,
) {
  const cwd = await authorized(a.cwd);
  if (a.op === "scan") return scan(cwd, a.source);
  const plan = await prepare(cwd, a.source, a.keys);
  if (a.op === "preview")
    return {
      expected: plan.expected,
      rows: plan.ready.map(({ row, markdown, output }) => ({
        key: row.key,
        sourcePath: row.sourcePath,
        target: row.target,
        markdown,
        files: output.map(({ path, mode }) => ({
          path,
          executable: !!(mode & 0o100),
        })),
      })),
    };
  if (a.expected !== plan.expected) throw changed();
  return exclusiveConfig(async () => {
    for (const { row } of plan.ready)
      if (await exists(cwd, row.target)) throw changed();
    beforePublish?.();
    const rows = [];
    for (const result of plan.ready) {
      try {
        if (result.row.key === "instructions") {
          if (await exists(cwd, "AGENTS.override.md")) throw changed();
          await (
            await configFile(cwd, "AGENTS.md")
          ).createGuide(result.markdown);
        } else await publishSkill(cwd, result);
        rows.push({
          key: result.row.key,
          target: result.row.target,
          done: true,
        });
      } catch (e) {
        rows.push({
          key: result.row.key,
          target: result.row.target,
          done: false,
          error: e instanceof Problem ? e.message : "迁移文件写入失败",
        });
      }
    }
    return { rows };
  });
}
