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
  unlink,
  writeFile,
  type FileHandle,
} from "node:fs/promises";
import { basename, dirname, join } from "node:path";
import { isDeepStrictEqual } from "node:util";
import { z } from "zod";
import { configFile, documentOf } from "./config-file.mts";
import { withHandle } from "./files.mts";
import { withImportNative } from "./import-native.mts";
import { Problem, type connectNative } from "./native.mts";
import { authorized } from "./projects.mts";
import {
  absent,
  handlePath,
  withProjectDotCodex,
} from "./project-dot-codex.mts";
import { hash, home } from "./runtime.mts";
import {
  withUserImportSource,
  withUserImportTarget,
} from "./import-user-paths.mts";

type Native = Awaited<ReturnType<typeof connectNative>>;
type Source = "claude-code" | "cursor";
const target = ".codex/hooks.json";
type Scope = string | undefined;
const directory = (cwd: Scope) =>
  cwd === undefined ? home : join(cwd, ".codex");
const hookTarget = (cwd: Scope) =>
  cwd === undefined ? join(home, "hooks.json") : target;
const inScope = (cwd: Scope, project: string, native?: string | null) =>
  cwd === undefined ? !native : native === project;
const changed = () => new Problem("integration.importChanged");
const invalid = (cwd: Scope) =>
  new Problem(
    cwd === undefined
      ? "integration.userHooksUnconfirmed"
      : "integration.projectHooksUnconfirmed",
  );
function withSource<T>(
  cwd: Scope,
  path: string,
  mode: "preview" | "list",
  fn: (fd: FileHandle) => Promise<T>,
) {
  return cwd === undefined
    ? withUserImportSource(path, mode, fn)
    : withHandle(cwd, path, mode, fn);
}
function withTarget<T>(
  cwd: Scope,
  create: boolean,
  fn: (fd: FileHandle) => Promise<T>,
) {
  return cwd === undefined
    ? withUserImportTarget("hooks", create, fn)
    : withProjectDotCodex(cwd, [], create, fn);
}
const sourcePaths = {
  "claude-code": {
    json: [".claude/settings.json", ".claude/settings.local.json"],
    scripts: ".claude/hooks",
  },
  cursor: { json: [".cursor/hooks.json"], scripts: ".cursor/hooks" },
};
const event = z.enum([
  "PreModelRequest",
  "PostModelRequest",
  "PreToolUse",
  "PermissionRequest",
  "PostToolUse",
  "PreCompact",
  "PostCompact",
  "SessionStart",
  "SessionEnd",
  "UserPromptSubmit",
  "SubagentStart",
  "SubagentStop",
  "Stop",
  "Interrupt",
]);
const handler = z
  .strictObject({
    type: z.literal("command"),
    command: z.string().min(1).max(32768),
    timeout: z.number().int().positive().max(86400).optional(),
    statusMessage: z.string().max(4096).optional(),
  })
  .refine((entry) => !entry.command.includes("\0"));
const group = z.strictObject({
  matcher: z.string().max(4096).optional(),
  hooks: z.array(handler).min(1).max(64),
});
const convertedHooks = z.strictObject({
  hooks: z.partialRecord(event, z.array(group).min(1).max(64)),
});
const notice = z.object({
  items: z
    .array(
      z.object({
        cwd: z.string().nullish(),
        itemType: z.string(),
        description: z.string(),
        details: z
          .object({
            hooks: z
              .array(z.object({ name: event }))
              .max(14)
              .default([]),
          })
          .nullish(),
      }),
    )
    .max(32),
});
type Asset = { path: string; data: Buffer; mode: number };
type Group = z.infer<typeof group>;
type Events = z.infer<typeof convertedHooks>["hooks"];

async function fromSource(
  cwd: Scope,
  path: string,
  max: number,
): Promise<Asset | undefined> {
  return withSource(cwd, path, "preview", async (fd) => {
    const st = await fd.stat({ bigint: true });
    if (st.size > BigInt(max)) throw new Problem("integration.hookLimit");
    const data = Buffer.alloc(Number(st.size));
    const { bytesRead } = await fd.read(data, 0, data.length, 0);
    if (
      bytesRead !== data.length ||
      st.ctimeNs !== (await fd.stat({ bigint: true })).ctimeNs
    )
      throw changed();
    return { path, data, mode: st.mode & 0o100n ? 0o700 : 0o600 };
  }).catch((e) => {
    if (e instanceof Problem && e.issue.code === "filesystem.missing")
      return undefined;
    throw e;
  });
}
async function fromScripts(cwd: Scope, root: string) {
  const scripts: Asset[] = [];
  let count = 0,
    bytes = 0;
  async function walk(path: string, depth: number) {
    if (depth > 8) throw new Problem("integration.hookDepth");
    const entries = await withSource(cwd, path, "list", (fd) =>
      readdir(handlePath(fd), { withFileTypes: true }),
    ).catch((e) => {
      if (
        !depth &&
        e instanceof Problem &&
        e.issue.code === "filesystem.missing"
      )
        return [];
      throw e;
    });
    for (const entry of entries.sort((a, b) => a.name.localeCompare(b.name))) {
      if (++count > 128) throw new Problem("integration.hookCount");
      const name = path + "/" + entry.name;
      if (entry.isDirectory()) await walk(name, depth + 1);
      else if (entry.isFile()) {
        const file = await fromSource(cwd, name, 4 * 1024 * 1024);
        if (!file) throw changed();
        bytes += file.data.length;
        if (bytes > 8 * 1024 * 1024) throw new Problem("integration.hookSize");
        scripts.push(file);
      } else throw new Problem("integration.hookLinks");
    }
  }
  await walk(root, 0);
  return scripts;
}
async function stageFiles(root: string, assets: Asset[]) {
  for (const asset of assets) {
    const file = join(root, asset.path);
    await mkdir(dirname(file), { recursive: true, mode: 0o700 });
    await writeFile(file, asset.data, { flag: "wx", mode: asset.mode });
  }
}
function shellQuote(path: string) {
  return "'" + path.replaceAll("'", "'\\''") + "'";
}

async function convert(cwd: Scope, origin: Source) {
  const layout = sourcePaths[origin];
  const inputs: Asset[] = [];
  for (const path of layout.json) {
    const file = await fromSource(cwd, path, 1024 * 1024);
    if (file) inputs.push(file);
  }
  if (!inputs.length) return null;
  return withImportNative(origin, async (project, cli) => {
    const root = cwd === undefined ? cli.home : project;
    const nativeTarget =
      cwd === undefined ? cli.configHome : join(project, ".codex");
    await stageFiles(root, inputs);
    const list = notice.safeParse(
      await (cwd === undefined ? cli.detectHome() : cli.detect()),
    );
    if (
      !list.success ||
      list.data.items.some((item) => !inScope(cwd, project, item.cwd))
    )
      throw invalid(cwd);
    const selected = list.data.items.filter(
      (item) => item.itemType === "HOOKS",
    );
    if (!selected.length) return null;
    if (selected.length !== 1 || !selected[0].details?.hooks.length)
      throw invalid(cwd);
    const scripts = await fromScripts(cwd, layout.scripts);
    await stageFiles(root, scripts);
    const result = await cli.convert(selected);
    const report = result.itemTypeResults.find(
      (item) => item.itemType === "HOOKS",
    );
    const reported = report?.successes.map((row) => row.target);
    if (
      !report ||
      report.failures.length ||
      report.successes.some((row) => !inScope(cwd, project, row.cwd))
    )
      throw invalid(cwd);
    const data = convertedHooks.safeParse(
      JSON.parse(await readFile(join(nativeTarget, "hooks.json"), "utf8")),
    );
    if (
      !data.success ||
      !isDeepStrictEqual(Object.keys(data.data.hooks).sort(), reported?.sort())
    )
      throw invalid(cwd);
    const output = await Promise.all(
      scripts.map(async (file) => {
        const path = "hooks/" + file.path.slice(layout.scripts.length + 1);
        const nativePath = join(nativeTarget, path);
        const bytes = await readFile(nativePath);
        if (!bytes.equals(file.data)) throw invalid(cwd);
        return { ...file, path };
      }),
    );
    for (const groups of Object.values(data.data.hooks)) {
      for (const group of groups)
        for (const rule of group.hooks) {
          for (const asset of output) {
            rule.command = rule.command.replaceAll(
              shellQuote(join(nativeTarget, asset.path)),
              () => shellQuote(join(directory(cwd), asset.path)),
            );
          }
          if (rule.command.includes(root)) throw invalid(cwd);
        }
    }
    return {
      hooks: data.data.hooks,
      scripts: output,
      sourcePath: inputs.map((item) => item.path).join(" · "),
      digest: hash(
        JSON.stringify(
          inputs.map(({ path, data }) => [path, hash(data.toString("base64"))]),
        ),
      ),
    };
  });
}

async function occupied(cwd: Scope, scripts: boolean) {
  return !!(await withTarget(cwd, false, async (fd) => {
    for (const name of scripts ? ["hooks.json", "hooks"] : ["hooks.json"]) {
      if (
        await lstat(join(handlePath(fd), name)).then(
          () => true,
          (e) => {
            if (absent(e)) return false;
            throw e;
          },
        )
      )
        return true;
    }
    return false;
  }));
}
export async function scanHooks(cwd: Scope, source: Source) {
  const found = await convert(cwd, source);
  if (!found) return [];
  const conflict = await occupied(cwd, !!found.scripts.length);
  return Object.keys(found.hooks).map((name) => ({
    key: "hook:" + name,
    kind: "HOOKS" as const,
    title: name,
    target: hookTarget(cwd),
    sourcePath: found.sourcePath,
    conflict,
  }));
}

const nativeRow = z.object({
  key: z.string(),
  currentHash: z.string(),
  sourcePath: z.string(),
  eventName: z.string(),
  handlerType: z.literal("command"),
  matcher: z.string().nullish(),
  command: z.string(),
  timeoutSec: z.number(),
  trustStatus: z.string(),
  source: z.string(),
  isManaged: z.boolean(),
});
async function verify(native: Native, cwd: Scope, events: Events) {
  const context = cwd ?? home;
  const { data } = await native.call("hooks/list", { cwds: [context] });
  const entry = data?.find((row: any) => row.cwd === context);
  const parsed = z
    .array(nativeRow)
    .safeParse(
      entry?.hooks?.filter(
        (row: any) => row.sourcePath === join(directory(cwd), "hooks.json"),
      ),
    );
  if (
    !parsed.success ||
    parsed.data.some(
      (row) =>
        row.trustStatus !== "untrusted" ||
        row.isManaged ||
        row.source !== (cwd === undefined ? "user" : "project"),
    )
  )
    throw invalid(cwd);
  const actual = [...parsed.data];
  for (const [name, groups] of Object.entries(events))
    for (const g of groups) {
      for (const h of g.hooks) {
        const type = name[0].toLowerCase() + name.slice(1);
        const i = actual.findIndex(
          (row) =>
            row.eventName === type &&
            (row.matcher ?? "") === (g.matcher ?? "") &&
            row.command === h.command &&
            (h.timeout === undefined || h.timeout === row.timeoutSec),
        );
        if (i < 0) throw invalid(cwd);
        actual.splice(i, 1);
      }
    }
  if (actual.length) throw invalid(cwd);
}
async function checkRememberedTrust(native: Native, cwd: Scope) {
  const { config, layers } = await native.call("config/read", {
    cwd,
    includeLayers: true,
  });
  const user = documentOf((await configFile()).original);
  const file =
    cwd === undefined ? null : documentOf((await configFile(cwd)).original);
  const path = join(directory(cwd), "hooks.json") + ":";
  const userLayers = (layers ?? [])
    .filter((layer: any) => layer.name?.type === "user")
    .map((layer: any) => layer.config);
  for (const scope of [user, file, config, ...userLayers]) {
    for (const [key, value] of Object.entries(
      (scope?.hooks as any)?.state ?? {},
    )) {
      if (
        (key.startsWith(path) || key.startsWith("file:" + path)) &&
        ((value as any)?.trusted_hash || (value as any)?.trusted_content_hash)
      )
        throw new Problem(
          cwd === undefined
            ? "integration.userHooksTrusted"
            : "integration.projectHooksTrusted",
        );
    }
  }
}
const move = `import ctypes, os, sys
rename = ctypes.CDLL(None, use_errno=True).renameat2
if rename(3, os.fsencode(sys.argv[1]), 3, os.fsencode(sys.argv[2]), 1):
    raise SystemExit(2 if ctypes.get_errno() == 17 else 1)`;
async function noReplace(fd: number, from: string, to: string) {
  const code = await new Promise<number | null>((resolve, reject) => {
    const child = spawn(
      "/usr/bin/python3",
      ["-I", "-S", "-c", move, from, to],
      {
        stdio: ["ignore", "ignore", "ignore", fd],
      },
    );
    child.once("error", reject);
    child.once("exit", resolve);
  });
  if (code === 2) throw changed();
  if (code !== 0) throw new Problem("integration.hookExists");
}
async function pristine(root: string, assets: Asset[]) {
  const expected = new Map(assets.map((f) => [f.path, f]));
  let count = 0;
  async function walk(path: string): Promise<boolean> {
    for (const item of await readdir(join(root, path), {
      withFileTypes: true,
    })) {
      const child = join(path, item.name);
      if (item.isDirectory()) {
        if (
          ![...expected.keys()].some((f) => f.startsWith(child + "/")) ||
          !(await walk(child))
        )
          return false;
      } else if (item.isFile()) {
        const asset = expected.get(child);
        if (!asset || !(await readFile(join(root, child))).equals(asset.data))
          return false;
        count++;
      } else return false;
    }
    return true;
  }
  return (await walk("hooks")) && count === assets.length;
}
export async function prepareHooks(
  native: Native,
  cwd: Scope,
  source: Source,
  keys: string[],
) {
  const found = await convert(cwd, source);
  if (!found || (await occupied(cwd, !!found.scripts.length))) throw changed();
  const hooks: Events = {};
  for (const key of keys) {
    const name = event.safeParse(key.slice(5));
    if (!name.success || !found.hooks[name.data]) throw changed();
    hooks[name.data] = found.hooks[name.data]!;
  }
  const text = JSON.stringify({ hooks }, null, 2) + "\n";
  const generation = native.state().generation;
  const directoryForHook = directory(cwd);
  return {
    expected: hash(
      JSON.stringify([
        cwd,
        source,
        generation,
        found.digest,
        text,
        found.scripts.map((f) => [
          f.path,
          f.mode,
          hash(f.data.toString("base64")),
        ]),
      ]),
    ),
    rows: Object.entries(hooks).map(([name, groups]) => ({
      key: "hook:" + name,
      kind: "HOOKS" as const,
      title: name,
      target: hookTarget(cwd),
      sourcePath: found.sourcePath,
      hook: groups.map((group: Group) => ({
        matcher: group.matcher,
        count: group.hooks.length,
      })),
      files: found.scripts.map(({ path, mode }) => ({
        path,
        executable: !!(mode & 0o100),
      })),
    })),
    async apply(beforePublish?: () => void) {
      if (
        native.state().generation !== generation ||
        (await occupied(cwd, !!found.scripts.length))
      )
        throw changed();
      await checkRememberedTrust(native, cwd);
      if (native.state().generation !== generation) throw changed();
      await withTarget(cwd, true, async (fd) => {
        const root = handlePath(fd),
          tmp = await mkdtemp(join(root, ".webui-hooks-"));
        const config = join(root, "hooks.json");
        let installed = false,
          copied = false,
          keep = false;
        let staged: Awaited<ReturnType<typeof lstat>> | undefined;
        let directory: Awaited<ReturnType<typeof lstat>> | undefined;
        try {
          await stageFiles(tmp, [
            { path: "hooks.json", mode: 0o600, data: Buffer.from(text) },
            ...found.scripts,
          ]);
          staged = await lstat(join(tmp, "hooks.json"));
          if (found.scripts.length) directory = await lstat(join(tmp, "hooks"));
          if (cwd !== undefined) await authorized(cwd);
          if (
            (await realpath(root)) !== directoryForHook ||
            native.state().generation !== generation
          )
            throw changed();
          beforePublish?.();
          if (directory) {
            await noReplace(fd.fd, basename(tmp) + "/hooks", "hooks");
            copied = true;
          }
          await link(join(tmp, "hooks.json"), config).catch((e) => {
            if (e.code === "EEXIST") throw changed();
            throw e;
          });
          installed = true;
          await fd.sync();
          if (native.state().generation !== generation) throw changed();
          await verify(native, cwd, hooks);
          if (native.state().generation !== generation) throw changed();
        } catch (error) {
          try {
            if (installed && staged) {
              const now = await lstat(config);
              if (
                now.dev !== staged.dev ||
                now.ino !== staged.ino ||
                (await readFile(config, "utf8")) !== text
              )
                throw changed();
              await unlink(config);
            }
            if (copied && directory) {
              const now = await lstat(join(root, "hooks"));
              if (
                now.dev !== directory.dev ||
                now.ino !== directory.ino ||
                !(await pristine(root, found.scripts))
              )
                throw changed();
              await noReplace(fd.fd, "hooks", basename(tmp) + "/hooks");
              if (!(await pristine(tmp, found.scripts))) {
                await noReplace(fd.fd, basename(tmp) + "/hooks", "hooks").catch(
                  () => {
                    keep = true;
                  },
                );
                throw changed();
              }
            }
            await fd.sync();
          } catch {
            throw new Problem(
              cwd === undefined
                ? "integration.userHooksChanged"
                : "integration.projectHooksChanged",
            );
          }
          throw error;
        } finally {
          if (!keep) await rm(tmp, { recursive: true, force: true });
        }
      });
      return keys.map((key) => ({ key, target: hookTarget(cwd), done: true }));
    },
  };
}
