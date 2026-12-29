import { constants as fs } from "node:fs";
import { link, open, mkdir, rename, unlink, realpath } from "node:fs/promises";
import { join } from "node:path";
import { isDeepStrictEqual } from "node:util";
import { parse } from "smol-toml";
import { z } from "zod";
import { hash, home, secret } from "./runtime.mts";
import {
  Problem,
  nativeResult,
  protocolProblem,
  requireCapability,
  type connectNative,
} from "./native.mts";
import {
  inspectConfig,
  type ConfigCapability,
} from "./config-capabilities.mts";
import { authorized } from "./projects.mts";

type Native = Awaited<ReturnType<typeof connectNative>>;
export async function readSettings(
  native: Native,
  key: ConfigCapability,
  file: string,
  cwd?: string,
) {
  const generation = requireCapability(native, key);
  const raw = await native.call("config/read", {
    includeLayers: true,
    ...(cwd ? { cwd } : {}),
  });
  if (generation !== native.state().generation)
    throw new Problem("runtime.generationChanged");
  const { layer, issue } = inspectConfig(key, raw, file);
  if (issue) throw protocolProblem("config/read · " + issue);
  return { config: raw.config, origins: raw.origins, layer };
}

const receipt = z.object({
  status: z.enum(["ok", "okOverridden"]),
  filePath: z.string().min(1),
  version: z.string().min(1),
});
type Snapshot = {
  generation: number;
  file: { path: string };
  layer: { version: string };
};

// Each caller has already checked scope, policy, confirmation and its
// client revision inside exclusiveConfig. Never retry a native write.
export async function writeSettings<T extends Snapshot>(
  native: Native,
  key: Exclude<ConfigCapability, "marketplaceSources" | "permissionDefaults">,
  before: T,
  edits: { keyPath: string; value: unknown }[],
  reread: () => Promise<T>,
) {
  if (requireCapability(native, key) !== before.generation)
    throw new Problem("runtime.generationChanged");
  const raw = await native.call("config/batchWrite", {
    edits: edits.map((edit) => ({ ...edit, mergeStrategy: "replace" })),
    filePath: before.file.path,
    expectedVersion: before.layer.version,
    reloadUserConfig: key === "memories",
  });
  const after = await reread();
  const result = nativeResult("config/batchWrite", receipt, raw);
  if (
    result.status !== "ok" ||
    result.filePath !== before.file.path ||
    result.version === before.layer.version ||
    result.version !== after.layer.version ||
    after.generation !== before.generation
  )
    throw new Problem("config.receiptMismatch");
  // Callers additionally compare their specific effective values.
  return after;
}

const missing = (e: unknown) => (e as NodeJS.ErrnoException).code === "ENOENT";
const changed = () => new Problem("config.changed");
const limit = 1024 * 1024;
const digest = (s: string | null) => hash(JSON.stringify(s));
async function read(path: string, max = limit) {
  const fd = await open(
    path,
    fs.O_RDONLY | fs.O_NOFOLLOW | fs.O_NONBLOCK,
  ).catch((e) => {
    if (missing(e)) return null;
    throw new Problem("config.pathDenied");
  });
  if (!fd) return null;
  try {
    const st = await fd.stat();
    if (
      !st.isFile() ||
      st.uid !== process.getuid!() ||
      st.nlink !== 1 ||
      st.mode & 0o022 ||
      st.size > max
    )
      throw new Problem("config.unsafeFile");
    return new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(
      await fd.readFile(),
    );
  } finally {
    await fd.close();
  }
}
async function write(
  path: string,
  body: string | null,
  prior: string | null,
  createOnly = false,
) {
  if (body === null) {
    if ((await read(path, 8 * limit)) !== prior) throw changed();
    await unlink(path);
    return;
  }
  const temp = path + "." + secret();
  const fd = await open(temp, "wx", 0o600);
  try {
    await fd.writeFile(body);
    await fd.sync();
    if ((await read(path, 8 * limit)) !== prior) throw changed();
    if (createOnly) {
      // A concurrent creator wins even if it appears after the version check.
      await link(temp, path).catch((error) => {
        if (error.code === "EEXIST") throw changed();
        throw error;
      });
    } else await rename(temp, path);
  } finally {
    await fd.close();
    await unlink(temp).catch(() => {});
  }
}

export function documentOf(body: string | null) {
  try {
    return parse(body ?? "", { integersAsBigInt: true, maxDepth: 64 });
  } catch {
    throw new Problem("config.invalidToml");
  }
}
// Only edit simple scalar assignments. A look-alike inside a multiline string,
// nested table or comment must not change the parsed document.
export function replaceFields(
  body: string | null,
  edits: Record<string, string | null>,
) {
  let text = body ?? "";
  const expected = documentOf(body);
  for (const [key, value] of Object.entries(edits)) {
    if (!/^[a-z_]+$/.test(key)) throw new Problem("config.invalidKey");
    if (value === null && !Object.hasOwn(expected, key)) continue;
    const literal =
      key === "approval_policy" && value === "deny-requests"
        ? "{ granular = { sandbox_approval = false, rules = false, skill_approval = false, request_permissions = false, mcp_elicitations = false } }"
        : JSON.stringify(value);
    if (Object.hasOwn(expected, key)) {
      const line = new RegExp(
        '^([ \\t]*(?:"' +
          key +
          "\"|'" +
          key +
          "'|" +
          key +
          ")[ \\t]*=[ \\t]*)(?:\"[^\"\\\\\\r\\n]*\"|'[^'\\r\\n]*')([ \\t]*(?:#[^\\r\\n]*)?\\r?)$",
        "m",
      );
      text = text.replace(line, (_, start, end: string) =>
        value === null ? end.trimStart() : start + literal + end,
      );
    } else
      text =
        key + " = " + literal + (text.includes("\r\n") ? "\r\n" : "\n") + text;
    if (value === null) delete expected[key];
    else expected[key] = documentOf(key + " = " + literal)[key];
  }
  if (
    Buffer.byteLength(text) > limit ||
    !isDeepStrictEqual(expected, documentOf(text))
  )
    throw new Problem("config.complexValue");
  return text;
}

let writing = false;
export async function exclusiveConfig<T>(run: () => Promise<T>) {
  if (writing) throw new Problem("config.busy");
  writing = true;
  try {
    return await run();
  } finally {
    writing = false;
  }
}

export async function configFile(
  cwd?: string,
  filename: "config.toml" | "AGENTS.md" | "AGENTS.override.md" = "config.toml",
) {
  const folder = cwd
    ? join(await authorized(cwd), filename === "config.toml" ? ".codex" : "")
    : home;
  const path = join(folder, filename);
  const backup = join(home, ".config-backup-" + hash(path) + ".bak");
  async function directory() {
    if (cwd) await authorized(cwd);
    const dir = await open(
      folder,
      fs.O_RDONLY | fs.O_DIRECTORY | fs.O_NOFOLLOW,
    ).catch((e) => {
      if (missing(e)) return null;
      throw new Problem("config.directoryLink");
    });
    if (!dir) return null;
    try {
      const st = await dir.stat();
      if (
        st.uid !== process.getuid!() ||
        st.mode & 0o002 ||
        (await realpath("/proc/self/fd/" + dir.fd)) !== folder
      )
        throw new Problem("config.directoryDenied");
      return dir;
    } catch (e) {
      await dir.close();
      throw e;
    }
  }
  const file = (fd: number) => "/proc/self/fd/" + fd + "/" + filename;
  const dir = await directory();
  const original = dir
    ? await read(file(dir.fd)).finally(() => dir.close())
    : null;
  const saved = await read(backup, 8 * limit);
  let previous: string | null | undefined;
  if (saved) {
    const b = JSON.parse(saved);
    if (
      b.path === path &&
      b.after === digest(original) &&
      (typeof b.before === "string" || b.before === null)
    )
      previous = b.before;
  }
  async function commit(next: string | null, verify: () => Promise<void>) {
    if (original === next) throw new Problem("config.unchanged");
    if (cwd) {
      await authorized(cwd);
      if (filename === "config.toml")
        await mkdir(folder, { mode: 0o700 }).catch((e) => {
          if (e.code !== "EEXIST") throw e;
        });
    }
    const handle = await directory();
    if (!handle) throw changed();
    const target = file(handle.fd);
    try {
      if ((await read(target)) !== original) throw changed();
      await write(
        backup,
        JSON.stringify({ path, before: original, after: digest(next) }),
        saved,
      );
      try {
        await write(target, next, original, original === null);
      } catch (error) {
        // The configuration may have been created between preview and the
        // atomic create. Preserve its contents and restore our previous backup.
        await write(
          backup,
          saved,
          JSON.stringify({ path, before: original, after: digest(next) }),
        ).catch(() => {});
        throw error;
      }
      try {
        await handle.sync();
        await verify();
        if ((await read(target)) !== next) throw changed();
      } catch {
        try {
          await write(target, original, next);
          await handle.sync();
          await write(
            backup,
            saved,
            JSON.stringify({ path, before: original, after: digest(next) }),
          );
        } catch {
          throw new Problem("config.rollbackConflict");
        }
        throw new Problem("config.rolledBack");
      }
    } finally {
      await handle.close();
    }
  }
  return {
    path,
    original,
    previous,
    commit,
    async createGuide(next: string) {
      if (!cwd || filename !== "AGENTS.md" || original !== null)
        throw changed();
      const handle = await directory();
      if (!handle) throw changed();
      try {
        const target = file(handle.fd);
        await write(target, next, null, true);
        await handle.sync();
        if ((await read(target)) !== next) throw changed();
      } finally {
        await handle.close();
      }
    },
    async checkpoint() {
      if (cwd) throw new Problem("config.userOnly");
      if ((await read(path)) !== original) throw changed();
      const dest = join(home, ".skills-config.bak");
      await write(
        dest,
        JSON.stringify({ before: original }),
        await read(dest, 8 * limit),
      );
    },
    version: hash(JSON.stringify([path, original, saved])),
  };
}
