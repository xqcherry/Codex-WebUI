import {
  createIssue,
  type AppIssue,
} from "../../packages/protocol/src/issues.mts";
import { errorBody, publicIssue, legacyMessage } from "./problem.mts";
import { spawn } from "node:child_process";
import {
  link,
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
import { parse as parseToml } from "smol-toml";
import { authorized } from "./projects.mts";
import { Problem, type connectNative } from "./native.mts";
import { withHandle } from "./files.mts";
import { readSkillBundle, skillBundle } from "./skill-manager.mts";
import { configFile, exclusiveConfig } from "./config-file.mts";
import { withImportNative } from "./import-native.mts";
import {
  isSettingsKey,
  prepareSettings,
  scanSettings,
  userSettingsImportRequest,
} from "./import-settings.mts";
import { hash, home } from "./runtime.mts";
import {
  userImportDirectory,
  withUserImportSource,
  withUserImportTarget,
} from "./import-user-paths.mts";
import { fileImportKey } from "./import-keys.mts";
import { withProjectDotCodex } from "./project-dot-codex.mts";
import { prepareHooks, scanHooks } from "./import-hooks.mts";

const source = z.enum(["claude-code", "cursor"]);
type Source = z.infer<typeof source>;
const key = z.union([
  fileImportKey,
  z
    .string()
    .regex(/^(?:config|mcp:[a-zA-Z0-9_-]{1,80}|hook:[A-Z][a-zA-Z]{1,32})$/),
]);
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
const changed = () => new Problem("integration.importChanged");
type FileScope = string | undefined;
const unconfirmed = (cwd: FileScope) =>
  new Problem(
    cwd === undefined ? "integration.userList" : "integration.projectList",
  );
const inScope = (cwd: FileScope, worker: string, returned?: string | null) =>
  cwd === undefined ? !returned : returned === worker;

async function optional<T>(
  cwd: FileScope,
  path: string,
  mode: "preview" | "list",
  run: (fd: FileHandle) => Promise<T>,
) {
  return (
    cwd === undefined
      ? withUserImportSource(path, mode, run)
      : withHandle(cwd, path, mode, run)
  ).catch((e) => {
    if (e instanceof Problem && e.issue.code === "filesystem.missing")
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
async function readInstruction(cwd: FileScope, rel: string) {
  return optional(cwd, rel, "preview", async (fd) => {
    const before = await fd.stat({ bigint: true });
    if (before.size > BigInt(maxFile))
      throw new Problem("integration.instructionsLimit");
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
      throw new Problem("integration.instructionsEncoding");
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

const targetKind = (row: Candidate) =>
  row.kind === "AGENTS_MD"
    ? "instruction"
    : row.kind === "SUBAGENTS"
      ? "agents"
      : "skills";
function targetLabel(cwd: FileScope, row: Candidate) {
  return cwd === undefined
    ? join(userImportDirectory(targetKind(row)), basename(row.target))
    : row.target;
}
async function destinationExists(cwd: FileScope, row: Candidate) {
  if (cwd === undefined) {
    const kind = targetKind(row);
    return !!(await withUserImportTarget(
      kind,
      false,
      async (fd) =>
        (await entryExists(fd, basename(row.target))) ||
        (kind === "instruction" &&
          (await entryExists(fd, "AGENTS.override.md"))),
    ).catch((e) => {
      if (e instanceof Problem && e.issue.code === "filesystem.missing")
        return false;
      throw e;
    }));
  }
  if (row.kind !== "SUBAGENTS") return exists(cwd, row.target);
  return !!(await withProjectDotCodex(cwd, ["agents"], false, (fd) =>
    lstat(join(fdPath(fd), basename(row.target))).then(
      () => true,
      (e) => {
        if (absent(e)) return false;
        throw e;
      },
    ),
  ));
}

async function entryExists(fd: FileHandle, name: string) {
  return lstat(join(fdPath(fd), name)).then(
    () => true,
    (e) => {
      if (absent(e)) return false;
      throw e;
    },
  );
}

async function extraSources(cwd: FileScope, origin: Source) {
  const results: Extra[] = [];
  let count = 0;
  async function scanFolder(path: string, kind: Extra["kind"], depth: number) {
    if (depth > 8) throw new Problem("integration.commandDepth");
    const items = await optional(cwd, path, "list", (fd) =>
      readdir(fdPath(fd), { withFileTypes: true }),
    );
    for (const item of items?.sort((a, b) => a.name.localeCompare(b.name)) ??
      []) {
      if (++count > 128) throw new Problem("integration.commandLimit");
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
  cwd: FileScope,
  project: string,
  cli: Worker,
  row: Extra,
  text: string,
): Promise<Candidate> {
  // Detect each source separately to bind the exact native slug/name to its
  // source file. Reproduce the relative path so nested command names agree.
  const stage =
    cwd === undefined ? cli.home : await mkdtemp(join(project, "describe-"));
  const stagedPath = join(stage, row.sourcePath);
  try {
    await saveFiles(stage, [
      { path: row.sourcePath, mode: 0o600, data: Buffer.from(text) },
    ]);
    const out = detected.safeParse(
      await (cwd === undefined ? cli.detectHome() : cli.detect(stage)),
    );
    if (
      !out.success ||
      out.data.items.some(
        (i) => !inScope(cwd, stage, i.cwd) || i.itemType !== row.kind,
      )
    )
      throw unconfirmed(cwd);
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
      throw unconfirmed(cwd);
    const title = names[0].name;
    const target =
      row.kind === "COMMANDS"
        ? destination + "/" + title
        : (cwd === undefined ? "agents" : agentDestination) +
          "/" +
          basename(row.sourcePath, ".md") +
          ".toml";
    const candidate = { ...row, title, target, conflict: false };
    candidate.conflict = await destinationExists(cwd, candidate);
    return candidate;
  } finally {
    await rm(cwd === undefined ? stagedPath : stage, {
      recursive: true,
      force: true,
    });
  }
}

async function candidates(
  cwd: FileScope,
  origin: Source,
): Promise<Candidate[]> {
  const cfg = settings[origin];
  const rows: Candidate[] = [];
  for (const path of cwd === undefined
    ? origin === "claude-code"
      ? [".claude/CLAUDE.md"]
      : []
    : cfg.instructions) {
    if (!(await readInstruction(cwd, path))?.trim()) continue;
    const row: Candidate = {
      key: "instructions",
      kind: "AGENTS_MD",
      sourcePath: path,
      target: "AGENTS.md",
      conflict: false,
    };
    row.conflict =
      (await destinationExists(cwd, row)) ||
      (cwd !== undefined && (await exists(cwd, "AGENTS.override.md")));
    rows.push(row);
    break;
  }
  const roots =
    cwd === undefined && origin === "cursor"
      ? ["skills", "skills-cursor"]
      : ["skills"];
  const seen = new Set<string>();
  let count = 0;
  for (const root of roots) {
    const skills = cfg.dir + "/" + root;
    const folders = await optional(cwd, skills, "list", (fd) =>
      readdir(fdPath(fd), { withFileTypes: true }),
    );
    if ((count += folders?.length ?? 0) > 128)
      throw new Problem("integration.skillCount");
    for (const folder of folders?.sort((a, b) =>
      a.name.localeCompare(b.name),
    ) ?? []) {
      if (
        !folder.isDirectory() ||
        !name.test(folder.name) ||
        seen.has(folder.name)
      )
        continue;
      const path = skills + "/" + folder.name;
      const synced =
        cwd === undefined &&
        origin === "claude-code" &&
        folder.name === "synced";
      if (
        !synced &&
        !(await optional(cwd, path + "/SKILL.md", "preview", async () => true))
      )
        continue;
      seen.add(folder.name);
      const row: Candidate = {
        key: "skill:" + folder.name,
        kind: "SKILLS",
        sourcePath: path,
        target: destination + "/" + folder.name,
        conflict: false,
      };
      row.conflict = await destinationExists(cwd, row);
      rows.push(row);
    }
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
async function scan(cwd: FileScope, origin: Source) {
  const list = await candidates(cwd, origin);
  const extras = await extraSources(cwd, origin);
  if (!list.length && !extras.length) return { rows: [] };
  return withImportNative(origin, async (project, cli) => {
    // Detection counts folders and instruction presence. Full source bytes are
    // sent only for the selected conversion in prepare().
    for (const item of list) {
      const target = join(
        cwd === undefined ? cli.home : project,
        item.sourcePath,
      );
      if (item.key === "instructions") {
        await mkdir(dirname(target), { recursive: true });
        await writeFile(target, "# Project import discovery\n");
      } else await mkdir(target, { recursive: true });
    }
    const data = detected.safeParse(
      await (cwd === undefined ? cli.detectHome() : cli.detect()),
    );
    if (
      !data.success ||
      data.data.items.some((i) => !inScope(cwd, project, i.cwd))
    )
      throw unconfirmed(cwd);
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
      throw unconfirmed(cwd);
    if (cwd === undefined)
      await rm(join(cli.home, settings[origin].dir), {
        recursive: true,
        force: true,
      });
    for (const row of extras) {
      const text = await readInstruction(cwd, row.sourcePath);
      if (text === undefined) throw changed();
      list.push(await describeExtra(cwd, project, cli, row, text));
    }
    return {
      rows: list.map((row) => ({
        ...row,
        target: row.target ? targetLabel(cwd, row) : "",
      })),
    };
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
    throw new Problem("integration.importFile");
  }
}
async function prepare(cwd: FileScope, origin: Source, keys: string[]) {
  if (new Set(keys).size !== keys.length)
    throw new Problem("integration.duplicateImport");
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
        const bundle =
          cwd === undefined
            ? await readSkillBundle(
                row.sourcePath,
                withUserImportSource,
                row.sourcePath === ".claude/skills/synced",
              )
            : await skillBundle(cwd, row.sourcePath);
        total += bundle.files.reduce((n, f) => n + f.data.length, 0);
        if (total > 32 * 1024 * 1024)
          throw new Problem("integration.skillImportLimit");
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
      throw new Problem("integration.targetDuplicate");
    await saveFiles(
      cwd === undefined ? cli.home : project,
      selected.flatMap((r) => r.input),
    );
    const found = detected.safeParse(
      await (cwd === undefined ? cli.detectHome() : cli.detect()),
    );
    if (
      !found.success ||
      found.data.items.some((i) => !inScope(cwd, project, i.cwd)) ||
      found.data.items.some(
        (i) =>
          !["AGENTS_MD", "SKILLS", "COMMANDS", "SUBAGENTS"].includes(
            i.itemType,
          ),
      )
    )
      throw unconfirmed(cwd);
    const kinds = new Set<string>(selected.map((r) => r.kind));
    if (
      found.data.items.length !== kinds.size ||
      found.data.items.some((i) => !kinds.has(i.itemType))
    )
      throw unconfirmed(cwd);
    const report = await cli.convert(found.data.items);
    if (
      report.itemTypeResults.some(
        (r) => r.failures.length || !kinds.has(r.itemType),
      )
    )
      throw new Problem("integration.importFile");
    const results: Prepared[] = [];
    for (const row of selected) {
      const kind = row.kind;
      const target =
        cwd === undefined
          ? join(
              targetKind(row) === "skills" ? cli.home : cli.configHome,
              row.target,
            )
          : join(project, row.target);
      const reported =
        kind === "AGENTS_MD" ? target : (row.title ?? row.key.slice(6));
      if (
        !report.itemTypeResults.some(
          (r) =>
            r.itemType === kind &&
            r.successes.some(
              (m) => inScope(cwd, project, m.cwd) && m.target === reported,
            ),
        )
      )
        throw new Problem("integration.importFile");
      if (kind === "AGENTS_MD") {
        const data = await readFile(target);
        if (!data.length || data.length > maxFile)
          throw new Problem("integration.importFile");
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
          throw new Problem("integration.importFile");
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
            throw new Problem("integration.importFile");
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
            throw new Problem("integration.importFile");
          output.push({ path, mode: f.mode, data: await readFile(location) });
        }
        results.push({
          row,
          output,
          markdown: output
            .filter((f) =>
              row.sourcePath === ".claude/skills/synced" && cwd === undefined
                ? basename(f.path) === "SKILL.md"
                : f.path === "SKILL.md",
            )
            .map((f) => decode(f.data))
            .join("\n\n---\n\n"),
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
    await publishSkillAt(fd, join(cwd, destination), result, () =>
      authorized(cwd),
    );
  });
}
async function publishSkillAt(
  fd: FileHandle,
  directory: string,
  result: Prepared,
  recheck?: () => Promise<unknown>,
) {
  const base = fdPath(fd);
  if ((await realpath(base)) !== directory) throw changed();
  const tmp = await mkdtemp(join(base, ".webui-import-"));
  try {
    await saveFiles(tmp, result.output);
    await recheck?.();
    if ((await realpath(base)) !== directory) throw changed();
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
    if (code !== 0) throw new Problem("integration.skillCreateFailed");
  } finally {
    await rm(tmp, { recursive: true, force: true });
  }
}

async function publishAgent(cwd: string, result: Prepared) {
  await withProjectDotCodex(cwd, ["agents"], true, async (fd) => {
    await publishFileAt(fd, join(cwd, agentDestination), result, () =>
      authorized(cwd),
    );
  });
}
async function publishFileAt(
  fd: FileHandle,
  directory: string,
  result: Prepared,
  recheck?: () => Promise<unknown>,
) {
  const base = fdPath(fd);
  const asset = result.output[0];
  const tmp = await mkdtemp(join(base, ".webui-import-"));
  const source = join(tmp, asset.path);
  const target = join(base, basename(result.row.target));
  try {
    await writeFile(source, asset.data, { mode: asset.mode, flag: "wx" });
    await recheck?.();
    if (
      (await realpath(base)) !== directory ||
      (result.row.kind === "AGENTS_MD" &&
        (await entryExists(fd, "AGENTS.override.md")))
    )
      throw changed();
    await link(source, target).catch((e) => {
      if (e.code === "EEXIST") throw changed();
      throw e;
    });
  } finally {
    await rm(tmp, { recursive: true, force: true });
  }
}

function filePreview(
  cwd: FileScope,
  { row, markdown, output, sandbox }: Prepared,
) {
  return {
    key: row.key,
    kind: row.kind,
    title: row.title,
    sandbox,
    sourcePath: row.sourcePath,
    target: targetLabel(cwd, row),
    markdown,
    files: output.map(({ path, mode }) => ({
      path,
      executable: !!(mode & 0o100),
    })),
  };
}

async function publishUserFile(result: Prepared) {
  const kind = targetKind(result.row);
  const directory = userImportDirectory(kind);
  await withUserImportTarget(kind, true, async (fd) => {
    if (kind === "skills") await publishSkillAt(fd, directory, result);
    else await publishFileAt(fd, directory, result);
  });
}

export async function userImport(
  native: Awaited<ReturnType<typeof connectNative>>,
  a: z.infer<typeof userSettingsImportRequest>,
  lock: () => () => void,
) {
  if (a.op === "scan") {
    const issues: AppIssue[] = [];
    const files = await scan(undefined, a.source).catch((e) => {
      issues.push(publicIssue(e));
      return { rows: [] };
    });
    const settings = await scanSettings(native, undefined, a.source).catch(
      (e) => {
        issues.push(publicIssue(e));
        return [];
      },
    );
    const hooks = await scanHooks(undefined, a.source).catch((e) => {
      issues.push(publicIssue(e));
      return [];
    });
    return {
      rows: [...files.rows, ...settings, ...hooks],
      issues,
      notices: issues.map(legacyMessage),
    };
  }
  if (new Set(a.keys).size !== a.keys.length)
    throw new Problem("integration.duplicateImport");
  const hookKeys = a.keys.filter((key) => key.startsWith("hook:")).sort();
  const fileKeys = a.keys.filter(
    (key) => !isSettingsKey(key) && !key.startsWith("hook:"),
  );
  const settingsKeys = a.keys.filter(isSettingsKey).sort();
  const generation = native.state().generation;
  const files = fileKeys.length
    ? await prepare(undefined, a.source, fileKeys)
    : undefined;
  const settings = settingsKeys.length
    ? await prepareSettings(native, undefined, a.source, settingsKeys)
    : undefined;
  const hooks = hookKeys.length
    ? await prepareHooks(native, undefined, a.source, hookKeys)
    : undefined;
  const expected = hash(
    JSON.stringify([
      home,
      generation,
      files?.expected,
      settings?.expected,
      hooks?.expected,
    ]),
  );
  if (a.op === "preview")
    return {
      expected,
      rows: [
        ...(files?.ready ?? []).map((result) => filePreview(undefined, result)),
        ...(settings?.rows ?? []),
        ...(hooks?.rows ?? []),
      ],
    };
  if (expected !== a.expected) throw changed();
  return exclusiveConfig(async () => {
    for (const { row } of files?.ready ?? [])
      if (await destinationExists(undefined, row)) throw changed();
    if (native.state().generation !== generation) throw changed();
    const release = lock();
    try {
      const rows: {
        key: string;
        target: string;
        done: boolean;
        error?: string;
        issue?: AppIssue;
      }[] = settings ? await settings.apply() : [];
      if (hooks) {
        try {
          rows.push(...(await hooks.apply()));
        } catch (e) {
          rows.push(
            ...hookKeys.map((key) => ({
              key,
              target: join(home, "hooks.json"),
              done: false,
              ...errorBody(publicIssue(e)),
            })),
          );
        }
      }
      for (const result of files?.ready ?? []) {
        const target = targetLabel(undefined, result.row);
        try {
          await publishUserFile(result);
          rows.push({ key: result.row.key, target, done: true });
        } catch (e) {
          rows.push({
            key: result.row.key,
            target,
            done: false,
            ...errorBody(publicIssue(e)),
          });
        }
      }
      return { rows };
    } finally {
      release();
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
    const issues: AppIssue[] = [];
    const settings = await scanSettings(native, cwd, a.source).catch(() => {
      // Invalid/sealed project settings do not hide independent file imports.
      issues.push(createIssue("integration.projectSettingsPartial"));
      return [];
    });
    const hooks = await scanHooks(cwd, a.source).catch(() => {
      issues.push(createIssue("integration.projectHooksPartial"));
      return [];
    });
    return {
      rows: [...files.rows, ...settings, ...hooks],
      issues,
      notices: issues.map(legacyMessage),
    };
  }
  if (new Set(a.keys).size !== a.keys.length)
    throw new Problem("integration.duplicateImport");
  const fileKeys = a.keys.filter(
    (k) => !isSettingsKey(k) && !k.startsWith("hook:"),
  );
  const settingsKeys = a.keys.filter(isSettingsKey).sort();
  const plan = fileKeys.length
    ? await prepare(cwd, a.source, fileKeys)
    : undefined;
  const settings = settingsKeys.length
    ? await prepareSettings(native, cwd, a.source, settingsKeys)
    : undefined;
  const hookKeys = a.keys.filter((k) => k.startsWith("hook:")).sort();
  const hooks = hookKeys.length
    ? await prepareHooks(native, cwd, a.source, hookKeys)
    : undefined;
  const expected = hash(
    JSON.stringify([plan?.expected, settings?.expected, hooks?.expected]),
  );
  if (a.op === "preview")
    return {
      expected,
      rows: [
        ...(plan?.ready ?? []).map((result) => filePreview(cwd, result)),
        ...(settings?.rows ?? []),
        ...(hooks?.rows ?? []),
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
      issue?: AppIssue;
    }[] = [];
    if (settings) rows.push(...(await settings.apply()));
    if (hooks) {
      try {
        beforePublish?.();
        rows.push(...(await hooks.apply(beforePublish)));
      } catch (e) {
        rows.push(
          ...hookKeys.map((key) => ({
            key,
            target: ".codex/hooks.json",
            done: false,
            ...errorBody(publicIssue(e)),
          })),
        );
      }
    }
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
          ...errorBody(publicIssue(e)),
        });
      }
    }
    return { rows };
  });
}
