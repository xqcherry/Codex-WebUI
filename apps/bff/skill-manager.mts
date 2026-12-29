import {
  mkdir,
  readdir,
  realpath,
  rename,
  rm,
  writeFile,
  mkdtemp,
  lstat,
} from "node:fs/promises";
import { join, dirname } from "node:path";
import { createHash } from "node:crypto";
import { z } from "zod";
import { configFile, exclusiveConfig } from "./config-file.mts";
import { hash, home } from "./runtime.mts";
import { authorized } from "./projects.mts";
import { withHandle, parts } from "./files.mts";
import { skillCatalog } from "./inputs.mts";
import { Problem, type connectNative } from "./native.mts";
type Native = Awaited<ReturnType<typeof connectNative>>;
const cwd = z.string().min(1),
  token = z.string().length(64),
  expected = token.optional();
export const skillRequest = z.discriminatedUnion("op", [
  z.strictObject({ cwd, op: z.literal("list") }),
  z.strictObject({
    cwd,
    op: z.literal("toggle"),
    id: token,
    enabled: z.boolean(),
    expected,
  }),
  z.strictObject({
    cwd,
    op: z.literal("install"),
    source: z.string().max(2048),
    expected,
  }),
]);

export async function skillBundle(cwd: string, source: string) {
  return readSkillBundle(source, (path, mode, fn) =>
    withHandle(cwd, path, mode, fn),
  );
}
export async function readSkillBundle(
  source: string,
  read: <T>(
    path: string,
    mode: "preview" | "list",
    fn: Parameters<typeof withHandle<T>>[3],
  ) => Promise<T>,
  synced = false,
) {
  const files: { path: string; data: Buffer; mode: number }[] = [];
  let size = 0,
    count = 0;
  const sum = createHash("sha256");
  async function scan(dir: string) {
    const names = await read(
      [source, dir].filter(Boolean).join("/"),
      "list",
      (fd) => readdir("/proc/self/fd/" + fd.fd, { withFileTypes: true }),
    );
    for (const entry of names.sort((a, b) => (a.name < b.name ? -1 : 1))) {
      if (synced && !dir && entry.name === ".trash") continue;
      const path = dir ? dir + "/" + entry.name : entry.name;
      if (
        ++count > 256 ||
        parts(path).length > 12 ||
        entry.name.includes("\ufffd")
      )
        throw new Problem("integration.skillDirectory");
      if (entry.isDirectory()) {
        await scan(path);
        continue;
      }
      if (!entry.isFile()) throw new Problem("integration.skillLinks");
      await read(
        [source, path].filter(Boolean).join("/"),
        "preview",
        async (fd) => {
          const before = await fd.stat({ bigint: true });
          if (before.size > 4194304n || (size += Number(before.size)) > 8388608)
            throw new Problem("integration.skillLimit");
          const data = Buffer.alloc(Number(before.size));
          const { bytesRead } = await fd.read(data, 0, data.length, 0);
          if (
            bytesRead !== data.length ||
            before.ctimeNs !== (await fd.stat({ bigint: true })).ctimeNs
          )
            throw new Problem("integration.skillChanged");
          const mode = before.mode & 0o100n ? 0o700 : 0o600;
          files.push({ path, data, mode });
          sum.update(JSON.stringify([path, mode, data.length])).update(data);
        },
      );
    }
  }
  if (source) parts(source);
  await scan("");
  const docs = files.filter((f) =>
    synced ? f.path.split("/").at(-1) === "SKILL.md" : f.path === "SKILL.md",
  );
  if (!docs.length || docs.some((doc) => doc.data.length > 128 * 1024))
    throw new Problem("integration.skillDefinition");
  const manifests = docs.map((doc) => {
    const text = new TextDecoder("utf-8", { fatal: true }).decode(doc.data);
    const header = /^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/.exec(text)?.[1];
    const name =
      header &&
      /^name:[ \t]*["']?([a-z0-9][a-z0-9-]{0,63})["']?[ \t]*\r?$/m.exec(
        header,
      )?.[1];
    if (!name || !/^description:/m.test(header!))
      throw new Problem("integration.skillMetadata");
    return { text, path: doc.path, name };
  });
  return {
    files,
    manifests,
    markdown: manifests[0].text,
    name: manifests[0].name,
    digest: sum.digest("hex"),
  };
}

function localSkillMutable(skill: { scope: string; pluginId?: string | null }) {
  return !skill.pluginId && (skill.scope === "repo" || skill.scope === "user");
}

export async function manageSkills(
  native: Native,
  a: z.infer<typeof skillRequest>,
) {
  const cwd = await authorized(a.cwd);
  const list = () => skillCatalog(native, cwd, true);
  const { items, errors } = await list();
  if (a.op === "list")
    return {
      errors,
      items: items.map(({ path, ...s }) => ({
        ...s,
        mutable: localSkillMutable(s),
      })),
    };
  if (a.op === "toggle") {
    const skill = items.find((s) => s.id === a.id);
    if (
      !skill ||
      !localSkillMutable(skill) ||
      skill.enabled === a.enabled
    )
      throw new Problem("integration.skillManaged");
    const config = await configFile();
    const expected = hash(JSON.stringify([config.version, skill, a.enabled]));
    if (!a.expected) return { expected, path: skill.path, name: skill.name };
    if (expected !== a.expected)
      throw new Problem("integration.skillConfigChanged");
    return exclusiveConfig(async () => {
      await config.checkpoint();
      const result = await native.call("skills/config/write", {
        path: skill.path,
        enabled: a.enabled,
      });
      const effective = (await list()).items.find((s) => s.id === a.id);
      if (
        result.effectiveEnabled !== a.enabled ||
        effective?.enabled !== a.enabled
      )
        throw new Problem("integration.skillMismatch");
      return { done: true };
    });
  }
  const { files, markdown, name, digest } = await skillBundle(cwd, a.source);
  if (items.some((s) => s.name === name))
    throw new Problem("integration.skillExists");
  const parent = join(home, "skills"),
    path = join(parent, name);
  const expected = hash(JSON.stringify([cwd, a.source, path, digest]));
  if (!a.expected)
    return {
      expected,
      path,
      name,
      markdown,
      files: files.map((f) => ({
        path: f.path,
        size: f.data.length,
        executable: f.mode === 0o700,
      })),
    };
  if (expected !== a.expected) throw new Problem("integration.installChanged");
  return exclusiveConfig(async () => {
    await mkdir(parent, { mode: 0o700 }).catch((e) => {
      if (e.code !== "EEXIST") throw e;
    });
    const root = await lstat(parent);
    if (
      !root.isDirectory() ||
      root.uid !== process.getuid!() ||
      root.mode & 0o022 ||
      (await realpath(parent)) !== parent
    )
      throw new Problem("integration.skillPath");
    if (
      await lstat(path).then(
        () => true,
        (e) => e.code !== "ENOENT",
      )
    )
      throw new Problem("integration.skillTargetExists");
    const tmp = await mkdtemp(join(home, ".skill-install-"));
    try {
      for (const f of files) {
        const target = join(tmp, f.path);
        await mkdir(dirname(target), { recursive: true, mode: 0o700 });
        await writeFile(target, f.data, { mode: f.mode, flag: "wx" });
      }
      await rename(tmp, path);
      try {
        const discovered = (await list()).items.find(
          (s) => s.path === join(path, "SKILL.md") && s.name === name,
        );
        if (!discovered) throw new Problem("integration.skillRejected");
        return { done: true, enabled: discovered.enabled };
      } catch (e) {
        await rename(path, tmp);
        throw e;
      }
    } finally {
      await rm(tmp, { recursive: true, force: true });
    }
  });
}
