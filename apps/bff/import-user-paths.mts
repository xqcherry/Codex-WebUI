import { constants } from "node:fs";
import { mkdir, open, realpath, type FileHandle } from "node:fs/promises";
import { dirname, join } from "node:path";
import { parts } from "./files.mts";
import { Problem } from "./native.mts";
import { home, profile } from "./runtime.mts";

const fdPath = (fd: FileHandle) => "/proc/self/fd/" + fd.fd;
const missing = (e: unknown) => (e as NodeJS.ErrnoException)?.code === "ENOENT";
const blocked = () => new Problem("integration.userPath");

async function within<T>(
  root: string,
  names: string[],
  mode: "preview" | "list",
  create: boolean,
  run: (fd: FileHandle) => Promise<T>,
) {
  const flags =
    constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK;
  const stack: FileHandle[] = [];
  const checked = async (
    path: string,
    dir: boolean,
    canonical: string,
    device?: number,
  ) => {
    const fd = await open(path, flags | (dir ? constants.O_DIRECTORY : 0));
    stack.push(fd);
    const st = await fd.stat();
    if (
      st.uid !== profile.uid ||
      st.mode & 0o022 ||
      (device !== undefined && st.dev !== device) ||
      !(dir ? st.isDirectory() : st.isFile() && st.nlink === 1) ||
      (await realpath(fdPath(fd))) !== canonical
    )
      throw blocked();
    return { fd, device: st.dev };
  };
  try {
    let { fd, device } = await checked(root, true, root);
    let canonical = root;
    for (const [index, name] of names.entries()) {
      const directory = mode === "list" || index < names.length - 1;
      const path = join(fdPath(fd), name);
      canonical = join(canonical, name);
      if (create && directory)
        await mkdir(path, { mode: 0o700 }).catch((e) => {
          if (e.code !== "EEXIST") throw e;
        });
      ({ fd } = await checked(path, directory, canonical, device));
    }
    return await run(fd);
  } catch (e) {
    if (e instanceof Problem) throw e;
    if (missing(e)) throw new Problem("filesystem.missing");
    throw blocked();
  } finally {
    await Promise.all(stack.map((fd) => fd.close()));
  }
}

export function withUserImportSource<T>(
  path: string,
  mode: "preview" | "list",
  run: (fd: FileHandle) => Promise<T>,
) {
  const names = parts(path);
  if (names[0] !== ".claude" && names[0] !== ".cursor") throw blocked();
  return within(profile.homeDirectory, names, mode, false, run);
}

type Target = "skills" | "agents" | "instruction" | "hooks";
export function userImportDirectory(kind: Target) {
  return kind === "skills"
    ? join(dirname(home), ".agents", "skills")
    : kind === "agents"
      ? join(home, "agents")
      : home;
}

export function withUserImportTarget<T>(
  kind: Target,
  create: boolean,
  run: (fd: FileHandle) => Promise<T>,
) {
  const root = kind === "skills" ? dirname(home) : home;
  const dirs =
    kind === "skills"
      ? [".agents", "skills"]
      : kind === "agents"
        ? ["agents"]
        : [];
  return within(root, dirs, "list", create, run);
}

export function withUserMemoryPath<T>(
  path: string,
  mode: "preview" | "list",
  run: (fd: FileHandle) => Promise<T>,
) {
  const names = parts(path);
  if (!["memories", "memories_v2"].includes(names[0])) throw blocked();
  return within(home, names, mode, false, run);
}
