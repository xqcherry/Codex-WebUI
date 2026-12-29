import { constants as f } from "node:fs";
import { createHash, randomUUID } from "node:crypto";
import {
  link,
  rename,
  unlink,
  open,
  readdir,
  lstat,
  type FileHandle,
} from "node:fs/promises";
import { authorized } from "./projects.mts";
import { Problem } from "./native.mts";
import { z } from "zod";
import { dirname } from "node:path";
import { parts, previewPath, sensitive, template } from "./file-path.mts";
import {
  authorizePreview,
  checkPreviewFolder,
  previewRoot,
} from "./preview-roots.mts";
import { repository } from "./repository.mts";
export { parts } from "./file-path.mts";

export const fileRequest = z.strictObject({
  cwd: z.string(),
  path: z.string().max(4096),
  mode: z.enum(["list", "preview"]),
});
const limit = 1024 * 1024;
const maxDownload = 16 * limit;

// Only a missing or concurrently changing file should offer manual retry.
// Permission and path errors require a different action.

function imageMime(bytes: Buffer) {
  if (bytes.subarray(0, 8).equals(Buffer.from("89504e470d0a1a0a", "hex")))
    return "image/png";
  if (bytes.subarray(0, 3).equals(Buffer.from("ffd8ff", "hex")))
    return "image/jpeg";
  if (["GIF87a", "GIF89a"].includes(bytes.toString("ascii", 0, 6)))
    return "image/gif";
  if (
    bytes.toString("ascii", 0, 4) === "RIFF" &&
    bytes.toString("ascii", 8, 12) === "WEBP"
  )
    return "image/webp";
}
export async function withHandle<T>(
  cwd: string,
  path: string,
  mode: "preview" | "list",
  fn: (handle: FileHandle) => Promise<T>,
) {
  return checkedHandle(cwd, parts(path), mode, authorized, fn);
}

async function checkedHandle<T>(
  cwd: string,
  names: string[],
  mode: "preview" | "list",
  check: (cwd: string) => Promise<unknown>,
  fn: (handle: FileHandle) => Promise<T>,
) {
  const flags = f.O_RDONLY | f.O_NOFOLLOW | f.O_NONBLOCK;
  const stack: FileHandle[] = [];
  try {
    await check(cwd);
    let handle = await open(cwd, flags | f.O_DIRECTORY);
    stack.push(handle);
    const root = await handle.stat();
    await check(cwd);
    const current = await lstat(cwd);
    if (current.dev !== root.dev || current.ino !== root.ino)
      throw new Problem("filesystem.projectChanged");
    for (const [i, name] of names.entries()) {
      const dir = mode === "list" || i < names.length - 1;
      const child = "/proc/self/fd/" + handle.fd + "/" + name;
      const st = await lstat(child);
      if (
        st.dev !== root.dev ||
        !(dir ? st.isDirectory() : st.isFile() && st.nlink === 1)
      )
        throw new Problem("filesystem.special");
      handle = await open(child, flags | (dir ? f.O_DIRECTORY : 0));
      stack.push(handle);
      const checked = await handle.stat();
      if (
        checked.ino !== st.ino ||
        checked.dev !== st.dev ||
        (!dir && checked.nlink !== 1)
      )
        throw new Problem("filesystem.changed");
    }
    return await fn(handle);
  } catch (e) {
    const code = (e as NodeJS.ErrnoException).code;
    if (code === "ENOENT" || code === "ENOTDIR")
      throw new Problem("filesystem.missing", { cause: e });
    if (code === "EACCES" || code === "EPERM")
      throw new Problem("filesystem.denied", { cause: e });
    throw e;
  } finally {
    await Promise.all(stack.map((h) => h.close()));
  }
}

type FileView = Partial<Awaited<ReturnType<typeof readPreview>>> & {
  entries?: { name: string; dir: boolean; readOnly?: boolean }[];
};
export async function browse(
  { cwd, path, mode }: z.infer<typeof fileRequest>,
  includeTemplates = false,
): Promise<FileView> {
  return withHandle(cwd, path, mode, async (handle) => {
    if (mode === "list") {
      const entries = (
        await readdir("/proc/self/fd/" + handle.fd, { withFileTypes: true })
      )
        .filter(
          (e) =>
            (!sensitive.test(e.name) && (e.isFile() || e.isDirectory())) ||
            (includeTemplates && e.isFile() && template.test(e.name)),
        )
        .map((e) => ({
          name: e.name,
          dir: e.isDirectory(),
          ...(includeTemplates && template.test(e.name)
            ? { readOnly: true }
            : {}),
        }));
      return {
        entries: entries.sort(
          (a, b) =>
            Number(b.dir) - Number(a.dir) || a.name.localeCompare(b.name),
        ),
      };
    }
    if (!path) throw new Problem("filesystem.fileRequired");

    return readPreview(handle);
  });
}

async function readPreview(handle: FileHandle, readOnly = false) {
  const data = Buffer.alloc(limit + 1);
  const before = await handle.stat({ bigint: true });
  let bytesRead = 0;
  while (bytesRead < data.length) {
    const n = await handle.read(
      data,
      bytesRead,
      data.length - bytesRead,
      bytesRead,
    );
    if (!n.bytesRead) break;
    bytesRead += n.bytesRead;
  }
  const after = await handle.stat({ bigint: true });
  if (
    before.ctimeNs !== after.ctimeNs ||
    before.size !== after.size ||
    BigInt(bytesRead) !==
      (after.size > BigInt(data.length) ? BigInt(data.length) : after.size)
  )
    throw new Problem("filesystem.readChanged");
  const bytes = data.subarray(0, Math.min(limit, bytesRead));
  const mime = imageMime(bytes);
  if (mime && bytesRead <= limit)
    return {
      binary: true,
      image: "data:" + mime + ";base64," + bytes.toString("base64"),
    };
  if (bytes.includes(0)) return { binary: true };
  try {
    return {
      text: new TextDecoder("utf-8", { fatal: true }).decode(bytes, {
        stream: bytesRead > limit,
      }),
      truncated: bytesRead > limit,
      version:
        readOnly || bytesRead > limit
          ? undefined
          : createHash("sha256")
              .update([before.dev, before.ino, before.ctimeNs].join(":"))
              .update(bytes)
              .digest("hex"),
      bom: bytes.subarray(0, 3).equals(Buffer.from([239, 187, 191])),
    };
  } catch {
    return { binary: true };
  }
}

const previewRequest = z.strictObject({
  cwd: z.string().min(1).max(4096).optional(),
  path: z.string().min(1).max(4096),
});

// No client-provided permission flag. A relative path always requires an
// authorized project. Absolute paths use only the separate preview grants.
export async function sidebarPreview(body: unknown) {
  const { cwd, path } = previewRequest.parse(body);
  if (cwd) {
    const { names, localDocs, example } = previewPath(path);
    if (!localDocs && !example) return browse({ cwd, path, mode: "preview" });
    // repository() verifies both registrations and both Git pointers for
    // a linked worktree. Never follow an arbitrary gitfile to another root.
    const root = localDocs ? (await repository(cwd)).main : cwd;
    return checkedHandle(
      root,
      names,
      "preview",
      authorized,
      async (handle) => ({
        ...(await readPreview(handle, true)),
        readOnly: true,
      }),
    );
  }
  if (!path.startsWith("/") || path.startsWith("//"))
    throw new Problem("filesystem.absolutePath");
  const root = previewRoot(path);
  if (!root) {
    // Derive a suggestion without probing the existence of the path.
    const marker = path.indexOf("/.git/local-docs/");
    const candidate = marker < 0 ? dirname(path) : path.slice(0, marker);
    if (!candidate || candidate === "/" || !path.startsWith(candidate + "/"))
      throw new Problem("filesystem.directoryRequired");
    checkPreviewFolder(candidate);
    previewPath(path.slice(candidate.length + 1));
    return { needsAccess: candidate };
  }
  const { names } = previewPath(path.slice(root.cwd.length + 1));
  return checkedHandle(
    root.cwd,
    names,
    "preview",
    authorizePreview,
    async (handle) => {
      const data = await readPreview(handle, true);
      await authorizePreview(root.cwd);
      return { ...data, readOnly: true };
    },
  );
}

export const downloadRequest = fileRequest.pick({ cwd: true, path: true });
export async function download({ cwd, path }: z.infer<typeof downloadRequest>) {
  if (!path) throw new Problem("filesystem.fileRequired");
  return withHandle(cwd, path, "preview", async (handle) => {
    const before = await handle.stat({ bigint: true });
    if (before.size > BigInt(maxDownload))
      throw new Problem("filesystem.downloadLimit");
    const bytes = Buffer.alloc(Number(before.size));
    let offset = 0;
    while (offset < bytes.length) {
      const { bytesRead } = await handle.read(
        bytes,
        offset,
        bytes.length - offset,
        offset,
      );
      if (!bytesRead) break;
      offset += bytesRead;
    }
    const after = await handle.stat({ bigint: true });
    if (
      offset !== bytes.length ||
      before.ctimeNs !== after.ctimeNs ||
      before.size !== after.size
    )
      throw new Problem("filesystem.downloadChanged");
    return bytes;
  });
}

export const searchRequest = z.strictObject({
  cwd: z.string(),
  query: z.string().trim().min(1).max(256),
});
export async function findFiles(
  { cwd, query }: z.infer<typeof searchRequest>,
  cancelled = () => false,
) {
  const needle = query.toLowerCase(),
    dirs = [""],
    matches: string[] = [];
  let scanned = 0,
    partial = false;
  // Traverse only directories accepted by the same descriptor checks as preview.
  while (dirs.length && !cancelled()) {
    const path = dirs.shift()!;
    if (++scanned > 400) {
      partial = true;
      break;
    }
    try {
      const { entries } = await browse({ cwd, path, mode: "list" });
      for (const entry of entries ?? []) {
        const child = path ? path + "/" + entry.name : entry.name;
        if (entry.dir) {
          if (
            ["node_modules", "vendor", ".venv", "target", "dist"].includes(
              entry.name,
            ) &&
            !needle.includes(entry.name)
          ) {
            partial = true;
            continue;
          }
          dirs.push(child);
        } else if (child.toLowerCase().includes(needle)) matches.push(child);
        if (matches.length >= 100) return { matches, partial: true };
      }
    } catch (e) {
      if (!path) throw e;
      partial = true;
    }
  }
  return { matches, partial };
}

const filePath = z.string().min(1).max(4096);
const source = { cwd: z.string(), path: filePath };
const expected = { ...source, version: z.string().regex(/^[a-f0-9]{64}$/) };
export const editRequest = z.discriminatedUnion("op", [
  z.strictObject({ ...source, op: z.literal("create") }),
  z.strictObject({
    ...expected,
    op: z.literal("save"),
    text: z
      .string()
      .max(limit)
      .refine((s) => !s.includes("\0") && Buffer.from(s).toString() === s),
  }),
  z.strictObject({ ...expected, op: z.literal("move"), to: filePath }),
  z.strictObject({ ...expected, op: z.literal("delete") }),
]);
const writing = new Set<string>();
async function parent<T>(
  cwd: string,
  path: string,
  fn: (target: string, dir: FileHandle) => Promise<T>,
) {
  const names = parts(path);
  const name = names.pop();
  if (!name) throw new Problem("filesystem.fileRequired");
  return withHandle(cwd, names.join("/"), "list", (dir) =>
    fn("/proc/self/fd/" + dir.fd + "/" + name, dir),
  );
}
export async function editFile(a: z.infer<typeof editRequest>) {
  const { cwd, path } = a;
  if (writing.has(cwd)) throw new Problem("filesystem.busy");
  writing.add(cwd);
  try {
    return await parent(cwd, path, async (target, dir) => {
      if (a.op === "create") {
        const handle = await open(target, "wx", 0o600);
        await handle.close();
        return { path };
      }
      const stat = await lstat(target, { bigint: true });
      if (
        !stat.isFile() ||
        stat.nlink !== 1n ||
        stat.uid !== BigInt(process.getuid!())
      )
        throw new Problem("filesystem.ownerOnly");
      async function verify() {
        const current = await lstat(target, { bigint: true });
        if (
          stat.dev !== current.dev ||
          stat.ino !== current.ino ||
          stat.ctimeNs !== current.ctimeNs
        )
          throw new Problem("filesystem.versionConflict");
      }
      const data = await browse({ cwd, path, mode: "preview" });
      if (!data.version || data.version !== a.version)
        throw new Problem("filesystem.versionConflict");
      if (a.op === "delete") {
        await verify();
        await unlink(target);
        return { path };
      }
      if (a.op === "move") {
        return parent(cwd, a.to, async (destination) => {
          await verify();
          // link is exclusive: a pre-existing destination must never be replaced.
          await link(target, destination);
          await unlink(target);
          return { path: a.to };
        });
      }
      if (!(stat.mode & 0o200n)) throw new Problem("filesystem.readOnly");
      const bytes = Buffer.from((data.bom ? "\ufeff" : "") + a.text);
      if (bytes.length > limit) throw new Problem("filesystem.editLimit");
      const temp = "/proc/self/fd/" + dir.fd + "/.webui-" + randomUUID();
      const out = await open(temp, "wx", 0o600);
      try {
        await out.writeFile(bytes);
        await out.chmod(Number(stat.mode & 0o777n));
        await out.sync();
        await verify();
        await rename(temp, target);
      } finally {
        await out.close();
        await unlink(temp).catch(() => {});
      }
      return { path };
    });
  } catch (e) {
    if (e instanceof Problem) throw e;
    if ((e as NodeJS.ErrnoException).code === "EEXIST")
      throw new Problem("filesystem.exists");
    throw new Problem("filesystem.operationFailed");
  } finally {
    writing.delete(cwd);
  }
}
