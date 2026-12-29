import { mkdir, open, realpath, stat, access, readdir } from "node:fs/promises";
import { store } from "./settings.mts";
import { homedir } from "node:os";
import { isAbsolute, join } from "node:path";
import { z } from "zod";
import { home, profile } from "./runtime.mts";
import { Problem } from "./native.mts";
const schema = z.array(
  z.strictObject({
    cwd: z.string(),
    pinned: z.boolean(),
    worktreeOf: z.string().optional(),
    dev: z.number(),
    ino: z.number(),
  }),
);
const projectStore = await store("projects", schema, []);
let rows = projectStore.get();
const indexByPath = () => new Map(rows.map((row) => [row.cwd, row]));
let byPath = indexByPath();
const inside = (path: string, root: string) =>
  path === root || path.startsWith(root + "/");

export async function projectDirectories(parts: string[]) {
  const root = profile.homeDirectory;
  if (
    root === "/" ||
    parts.some((part) => !part || part.startsWith(".") || /[/\x00]/.test(part))
  )
    throw new Problem("filesystem.browseDenied");
  const path = join(root, ...parts);
  try {
    if ((await realpath(path)) !== path || inside(path, home))
      throw new Error();
    await access(path, 5);
    const entries = await readdir(path, { withFileTypes: true });
    return {
      path,
      selectable: parts.length > 0 && !inside(home, path),
      names: entries
        .filter(
          (entry) =>
            entry.isDirectory() &&
            !entry.name.startsWith(".") &&
            !inside(join(path, entry.name), home),
        )
        .map((entry) => entry.name)
        .sort((a, b) => a.localeCompare(b, "zh-CN", { numeric: true })),
    };
  } catch {
    throw new Problem("filesystem.browseDenied");
  }
}
export async function createProjectDirectory(parts: string[], name: string) {
  if (
    parts.length >= 64 ||
    !name.trim() ||
    name !== name.trim() ||
    name.startsWith(".") ||
    /[\\/\x00-\x1f\x7f]/.test(name) ||
    Buffer.byteLength(name) > 255
  )
    throw new Problem("filesystem.directoryName");
  const { path } = await projectDirectories(parts);
  const target = join(path, name);
  if (inside(target, home) || inside(home, target))
    throw new Problem("filesystem.directoryProtected");
  // Pin the verified parent across mkdir; never follow a replacement symlink.
  try {
    const parent = await open(path, "r");
    try {
      const dir = "/proc/self/fd/" + parent.fd;
      if (
        !(await parent.stat()).isDirectory() ||
        (await realpath(dir)) !== path
      )
        throw new Error();
      await mkdir(join(dir, name), { mode: 0o700 });
      return { parts: [...parts, name] };
    } finally {
      await parent.close();
    }
  } catch (e) {
    const code = (e as NodeJS.ErrnoException).code;
    if (code === "EEXIST") throw new Problem("filesystem.nameConflict");
    if (["EPERM", "EACCES", "EROFS"].includes(code ?? ""))
      throw new Problem("filesystem.createDenied");
    throw new Problem("filesystem.createFailed");
  }
}

export async function resolveProject(path: string) {
  if (!isAbsolute(path)) throw new Problem("filesystem.absolutePath");
  const cwd = await realpath(path).catch(() => null);
  if (
    !cwd ||
    cwd === "/" ||
    cwd === homedir() ||
    cwd === profile.homeDirectory ||
    cwd === home ||
    cwd.startsWith(home + "/") ||
    home.startsWith(cwd + "/")
  )
    throw new Problem("filesystem.directoryProtected");
  if (
    cwd
      .split("/")
      .some((x) =>
        [
          ".ssh",
          ".gnupg",
          ".aws",
          ".kube",
          ".git",
          ".codex",
          ".azure",
          ".docker",
        ].includes(x),
      )
  )
    throw new Problem("filesystem.sensitiveDirectory");
  await access(cwd, 5).catch(() => {
    throw new Problem("filesystem.unreadable");
  });
  const s = await stat(cwd);
  if (!s.isDirectory()) throw new Problem("filesystem.selectDirectory");
  return { cwd, dev: s.dev, ino: s.ino };
}

const suspended = new Set<string>();
export function suspend(path: string) {
  if (suspended.has(path)) throw new Problem("filesystem.removing");
  suspended.add(path);
  return () => suspended.delete(path);
}
export async function authorized(cwd: string) {
  const p = await resolveProject(cwd);
  const registered = byPath.get(cwd);
  if (
    suspended.has(cwd) ||
    p.cwd !== cwd ||
    registered?.dev !== p.dev ||
    registered.ino !== p.ino
  )
    throw new Problem("filesystem.projectRequired");
  return cwd;
}
export const managedBy = (cwd: string) => byPath.get(cwd)?.worktreeOf;
export const projects = () =>
  Promise.all(
    rows.map(async ({ cwd, pinned, worktreeOf }) => ({
      ...(worktreeOf ? { worktreeOf } : {}),
      cwd,
      pinned,
      available: await authorized(cwd).then(
        () => true,
        () => false,
      ),
    })),
  );
type Move = { op: "move"; anchorCwd: string; position: "before" | "after" };

// Keep the opposite group's slots untouched, including when a project is later unpinned.
function moveProject(next: typeof rows, index: number, op: Move | "up" | "down") {
  const source = next[index];
  if (!source) throw new Problem("filesystem.projectMissing");
  const group = next.filter((p) => p.pinned === source.pinned);
  const from = group.indexOf(source);
  const anchor = typeof op === "string"
    ? group[from + (op === "up" ? -1 : 1)]
    : group.find((p) => p.cwd === op.anchorCwd);
  if (!anchor) {
    if (typeof op === "string") return;
    throw new Problem("filesystem.projectMove");
  }
  if (source === anchor) return;
  const after = typeof op === "string" ? op === "down" : op.position === "after";
  group.splice(from, 1);
  group.splice(group.indexOf(anchor) + Number(after), 0, source);
  let slot = 0;
  for (const [i, project] of next.entries()) {
    if (project.pinned === source.pinned) next[i] = group[slot++];
  }
}

// Serialize the complete read-modify-write. Enqueuing only the file write
// would let two clients both derive their move from the same old order.
let writes = Promise.resolve();
export async function change(
  cwd: string,
  op: "add" | "remove" | "pin" | "up" | "down" | Move,
  confirmed?: { dev: number; ino: number },
  worktreeOf?: string,
) {
  const previous = writes;
  let release!: () => void;
  writes = new Promise<void>((resolve) => { release = resolve; });
  await previous;
  try {
    const next = structuredClone(rows),
      i = next.findIndex((x) => x.cwd === cwd);
    if (op === "add") {
      const p = await resolveProject(cwd);
      if (p.cwd !== cwd || p.ino !== confirmed?.ino || p.dev !== confirmed.dev)
        throw new Problem("filesystem.pathChanged");
      if (i >= 0)
        next[i] = {
          ...p,
          pinned: next[i].pinned,
          worktreeOf:
            worktreeOf ??
            (p.dev === next[i].dev && p.ino === next[i].ino
              ? next[i].worktreeOf
              : undefined),
        };
      else next.unshift({ ...p, pinned: false, worktreeOf });
    } else if (typeof op !== "string" || op === "up" || op === "down") {
      moveProject(next, i, op);
    } else if (i >= 0) {
      if (op === "remove") next.splice(i, 1);
      if (op === "pin") next[i].pinned = !next[i].pinned;
    }
    await projectStore.update(() => next);
    rows = next;
    byPath = indexByPath();
    return projects();
  } finally {
    release();
  }
}
