import { spawn } from "node:child_process";
import {
  link,
  lstat,
  mkdir,
  mkdtemp,
  open,
  readFile,
  readdir,
  realpath,
  rm,
  writeFile,
} from "node:fs/promises";
import { constants as fs } from "node:fs";
import type { FileHandle } from "node:fs/promises";
import { basename, dirname, join } from "node:path";
import { z } from "zod";
import { parse as parseToml } from "smol-toml";
import { authorized } from "./projects.mts";
import { Problem, type connectNative } from "./native.mts";
import { withHandle } from "./files.mts";
import { skillBundle } from "./skill-manager.mts";
import { configFile, exclusiveConfig } from "./config-file.mts";
import { withImportNative } from "./import-native.mts";
import {
  isSettingsKey,
  prepareSettings,
  scanSettings,
} from "./import-settings.mts";
import { hash } from "./runtime.mts";

const source = z.enum(["claude-code", "cursor"]);
type Source = z.infer<typeof source>;
const key = z
  .string()
  .regex(
    /^(?:instructions|skill:[a-z0-9][a-z0-9-]{0,63}|(?:command|agent):[a-f0-9]{64}|config|mcp:[a-zA-Z0-9_-]{1,80})$/,
  );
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
const agentDestination = ".codex/agents";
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
  kind: "AGENTS_MD" | "SKILLS" | "COMMANDS" | "SUBAGENTS";
  sourcePath: string;
  target: string;
  conflict: boolean;
  unavailable?: boolean;
  title?: string;
};
type Assets = { path: string; mode: number; data: Buffer }[];
type Selected = Candidate & { input: Assets; digest: string };
type Extra = Pick<Candidate, "key" | "sourcePath"> & {
  kind: "COMMANDS" | "SUBAGENTS";
};
type Worker = Parameters<Parameters<typeof withImportNative>[1]>[1];

// Restrict .codex access to this fixed subtree. The generic project file
// browser must continue to reject .codex, including its config and credentials.
async function withAgentDirectory<T>(
  cwd: string,
  create: boolean,
  fn: (fd: FileHandle) => Promise<T>,
) {
  return withHandle(cwd, "", "list", async (root) => {
    const handles: FileHandle[] = [];
    let fd = root;
    let resolved = cwd;
    const device = (await root.stat()).dev;
    try {
      for (const component of [".codex", "agents"]) {
        const path = join(fdPath(fd), component);
        resolved = join(resolved, component);
        if (create)
          await mkdir(path, { mode: 0o700 }).catch((e) => {
            if (e.code !== "EEXIST") throw e;
          });
        const next = await open(
          path,
          fs.O_RDONLY | fs.O_DIRECTORY | fs.O_NOFOLLOW,
        ).catch((e) => {
          if (absent(e) && !create) return undefined;
          throw new Problem("子代理目标目录路径或权限异常");
        });
        if (!next) return undefined;
        handles.push(next);
        const st = await next.stat();
        if (
          st.dev !== device ||
          st.uid !== process.getuid?.() ||
          st.mode & 0o002 ||
          (await realpath(fdPath(next))) !== resolved
        )
          throw new Problem("子代理目标目录路径或权限异常");
        fd = next;
      }
      return await fn(fd);
    } finally {
      await Promise.all(handles.map((handle) => handle.close()));
    }
  });
}

async function destinationExists(cwd: string, row: Candidate) {
  if (row.kind !== "SUBAGENTS") return exists(cwd, row.target);
  return !!(await withAgentDirectory(cwd, false, (fd) =>
    lstat(join(fdPath(fd), basename(row.target))).then(
      () => true,
      (e) => {
        if (absent(e)) return false;
        throw e;
      },
    ),
  ));
}

async function extraSources(cwd: string, origin: Source) {
  const results: Extra[] = [];
  let count = 0;
  async function scanFolder(path: string, kind: Extra["kind"], depth: number) {
    if (depth > 8) throw new Problem("项目命令或子代理来源目录层级过深");
    const items = await optional(cwd, path, "list", (fd) =>
      readdir(fdPath(fd), { withFileTypes: true }),
    );
    for (const item of items?.sort((a, b) => a.name.localeCompare(b.name)) ??
      []) {
      if (++count > 128) throw new Problem("项目命令和子代理来源超过 128 项");
      if (!/^[a-zA-Z0-9][a-zA-Z0-9_.-]{0,95}$/.test(item.name)) continue;
      const sourcePath = path + "/" + item.name;
      if (item.isDirectory() && kind === "COMMANDS") {
        await scanFolder(sourcePath, kind, depth + 1);
      } else if (
        item.isFile() &&
        item.name.endsWith(".md") &&
        item.name !== "README.md"
      ) {
        results.push({
          key: (kind === "COMMANDS" ? "command:" : "agent:") + hash(sourcePath),
          kind,
          sourcePath,
        });
      }
    }
  }
  await scanFolder(settings[origin].dir + "/commands", "COMMANDS", 0);
  await scanFolder(settings[origin].dir + "/agents", "SUBAGENTS", 0);
  return results;
}

async function describeExtra(
  cwd: string,
  project: string,
  cli: Worker,
  row: Extra,
  text: string,
): Promise<Candidate> {
  // Detect each source separately to bind the exact native slug/name to its
  // source file. Reproduce the relative path so nested command names agree.
  const stage = await mkdtemp(join(project, "describe-"));
  try {
    await saveFiles(stage, [
      { path: row.sourcePath, mode: 0o600, data: Buffer.from(text) },
    ]);
    const out = detected.safeParse(await cli.detect(stage));
    if (
      !out.success ||
      out.data.items.some((i) => i.cwd !== stage || i.itemType !== row.kind)
    )
      throw new Problem("CLI 未确认当前项目的迁移清单");
    const names = out.data.items.flatMap((item) =>
      row.kind === "COMMANDS"
        ? (item.details?.commands ?? [])
        : (item.details?.subagents ?? []),
    );
    if (!names.length)
      return { ...row, target: "", conflict: false, unavailable: true };
    if (
      names.length !== 1 ||
      (row.kind === "COMMANDS" && !name.test(names[0].name)) ||
      !names[0].name ||
      names[0].name.length > 256
    )
      throw new Problem("CLI 未确认当前项目的迁移清单");
    const title = names[0].name;
    const target =
      row.kind === "COMMANDS"
        ? destination + "/" + title
        : agentDestination + "/" + basename(row.sourcePath, ".md") + ".toml";
    const candidate = { ...row, title, target, conflict: false };
    candidate.conflict = await destinationExists(cwd, candidate);
    return candidate;
  } finally {
    await rm(stage, { recursive: true, force: true });
  }
}

async function candidates(cwd: string, origin: Source): Promise<Candidate[]> {
  const cfg = settings[origin];
  const rows: Candidate[] = [];
  for (const path of cfg.instructions) {
    if (!(await readInstruction(cwd, path))?.trim()) continue;
    rows.push({
      key: "instructions",
      kind: "AGENTS_MD",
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
      kind: "SKILLS",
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
            commands: z.array(z.object({ name: z.string() })).default([]),
            subagents: z.array(z.object({ name: z.string() })).default([]),
          })
          .nullable()
          .optional(),
      }),
    )
    .max(32),
});
async function scan(cwd: string, origin: Source) {
  const list = await candidates(cwd, origin);
  const extras = await extraSources(cwd, origin);
  if (!list.length && !extras.length) return { rows: [] };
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
    for (const row of extras) {
      const text = await readInstruction(cwd, row.sourcePath);
      if (text === undefined) throw changed();
      list.push(await describeExtra(cwd, project, cli, row, text));
    }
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
type Prepared = {
  row: Selected;
  output: Assets;
  markdown: string;
  sandbox?: string;
};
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
  const extras = keys.some(
    (k) => k.startsWith("command:") || k.startsWith("agent:"),
  )
    ? await extraSources(cwd, origin)
    : [];
  const ready = await withImportNative(origin, async (project, cli) => {
    const selected: Selected[] = [];
    let total = 0;
    for (const key of keys.sort()) {
      const extra = extras.find((row) => row.key === key);
      let row = available.find((r) => r.key === key);
      let text: string | undefined;
      if (extra) {
        text = await readInstruction(cwd, extra.sourcePath);
        if (text === undefined) throw changed();
        row = await describeExtra(cwd, project, cli, extra, text);
      }
      if (!row || row.conflict || row.unavailable) throw changed();
      if (row.kind === "SKILLS") {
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
      } else {
        text ??= await readInstruction(cwd, row.sourcePath);
        if (!text?.trim()) throw changed();
        selected.push({
          ...row,
          input: [
            { path: row.sourcePath, data: Buffer.from(text), mode: 0o600 },
          ],
          digest: hash(text),
        });
      }
    }
    if (new Set(selected.map((row) => row.target)).size !== selected.length)
      throw new Problem("所选迁移项包含同一目标，请只保留其中一项");
    await saveFiles(
      project,
      selected.flatMap((r) => r.input),
    );
    const found = detected.safeParse(await cli.detect());
    if (
      !found.success ||
      found.data.items.some((i) => i.cwd !== project) ||
      found.data.items.some(
        (i) =>
          !["AGENTS_MD", "SKILLS", "COMMANDS", "SUBAGENTS"].includes(
            i.itemType,
          ),
      )
    )
      throw new Problem("CLI 未确认当前项目的迁移清单");
    const kinds = new Set<string>(selected.map((r) => r.kind));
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
      const kind = row.kind;
      const target = join(project, row.target);
      const reported =
        kind === "AGENTS_MD" ? target : (row.title ?? row.key.slice(6));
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
      } else if (kind === "COMMANDS" || kind === "SUBAGENTS") {
        const file = kind === "COMMANDS" ? join(target, "SKILL.md") : target;
        const st = await lstat(file);
        if (
          !st.isFile() ||
          st.nlink !== 1 ||
          st.size > maxFile ||
          (await realpath(file)) !== file
        )
          throw new Problem("CLI 未生成有效的迁移文件");
        const data = await readFile(file);
        const markdown = decode(data);
        let sandbox: string | undefined;
        if (kind === "SUBAGENTS") {
          try {
            const config = z
              .object({
                name: z.string(),
                description: z.string(),
                developer_instructions: z.string(),
                sandbox_mode: z
                  .enum(["read-only", "workspace-write"])
                  .optional(),
                model_reasoning_effort: z
                  .enum(["none", "minimal", "low", "medium", "high", "xhigh"])
                  .optional(),
              })
              .strict()
              .parse(parseToml(markdown));
            if (config.name !== reported) throw new Error();
            sandbox = config.sandbox_mode;
          } catch {
            throw new Problem("CLI 未生成有效的迁移文件");
          }
        }
        results.push({
          row,
          output: [{ path: basename(file), mode: 0o600, data }],
          markdown,
          sandbox,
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

async function publishAgent(cwd: string, result: Prepared) {
  await withAgentDirectory(cwd, true, async (fd) => {
    const base = fdPath(fd);
    const asset = result.output[0];
    const tmp = await mkdtemp(join(base, ".webui-import-"));
    const source = join(tmp, asset.path);
    const target = join(base, basename(result.row.target));
    try {
      await writeFile(source, asset.data, { mode: asset.mode, flag: "wx" });
      await authorized(cwd);
      if ((await realpath(base)) !== join(cwd, agentDestination))
        throw changed();
      await link(source, target).catch((e) => {
        if (e.code === "EEXIST") throw changed();
        throw e;
      });
    } finally {
      await rm(tmp, { recursive: true, force: true });
    }
  });
}

export async function projectImport(
  native: Awaited<ReturnType<typeof connectNative>>,
  a: z.infer<typeof projectImportRequest>,
  beforePublish?: () => void,
) {
  const cwd = await authorized(a.cwd);
  if (a.op === "scan") {
    const files = await scan(cwd, a.source);
    try {
      return {
        rows: [...files.rows, ...(await scanSettings(native, cwd, a.source))],
      };
    } catch {
      // Invalid/sealed project settings do not hide independent file imports.
      return {
        rows: files.rows,
        notice: "项目设置或 MCP 清单未通过校验，其他项目迁移仍可继续",
      };
    }
  }
  if (new Set(a.keys).size !== a.keys.length) throw new Problem("迁移项重复");
  const fileKeys = a.keys.filter((k) => !isSettingsKey(k));
  const settingsKeys = a.keys.filter(isSettingsKey).sort();
  const plan = fileKeys.length
    ? await prepare(cwd, a.source, fileKeys)
    : undefined;
  const settings = settingsKeys.length
    ? await prepareSettings(native, cwd, a.source, settingsKeys)
    : undefined;
  const expected = hash(JSON.stringify([plan?.expected, settings?.expected]));
  if (a.op === "preview")
    return {
      expected,
      rows: [
        ...(plan?.ready ?? []).map(({ row, markdown, output, sandbox }) => ({
          key: row.key,
          kind: row.kind,
          title: row.title,
          sandbox,
          sourcePath: row.sourcePath,
          target: row.target,
          markdown,
          files: output.map(({ path, mode }) => ({
            path,
            executable: !!(mode & 0o100),
          })),
        })),
        ...(settings?.rows ?? []),
      ],
    };
  if (a.expected !== expected) throw changed();
  return exclusiveConfig(async () => {
    for (const { row } of plan?.ready ?? [])
      if (await destinationExists(cwd, row)) throw changed();
    beforePublish?.();
    const rows: {
      key: string;
      target: string;
      done: boolean;
      error?: string;
    }[] = [];
    if (settings) rows.push(...(await settings.apply()));
    for (const result of plan?.ready ?? []) {
      try {
        if (result.row.key === "instructions") {
          if (await exists(cwd, "AGENTS.override.md")) throw changed();
          await (
            await configFile(cwd, "AGENTS.md")
          ).createGuide(result.markdown);
        } else if (result.row.kind === "SUBAGENTS")
          await publishAgent(cwd, result);
        else await publishSkill(cwd, result);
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
