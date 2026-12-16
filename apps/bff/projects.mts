import { mkdir, open, realpath, stat, access, readdir } from "node:fs/promises";
import { store } from "./settings.mts";
import { homedir } from "node:os";
import { isAbsolute, join, resolve } from "node:path";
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
    throw new Problem("目录不可浏览");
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
    throw new Problem("目录不可浏览");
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
    throw new Problem("文件夹名称无效");
  const { path } = await projectDirectories(parts);
  const target = join(path, name);
  if (inside(target, home) || inside(home, target))
    throw new Problem("目录不可用或受保护");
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
    if (code === "EEXIST") throw new Problem("已存在同名文件或文件夹");
    if (["EPERM", "EACCES", "EROFS"].includes(code ?? ""))
      throw new Problem("没有权限在此创建文件夹");
    throw new Problem("创建失败，请检查目录后重试");
  }
}

export async function resolveProject(path: string) {
  if (!isAbsolute(path)) throw new Problem("请输入绝对路径");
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
    throw new Problem("目录不可用或受保护");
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
    throw new Problem("不能授权敏感目录");
  await access(cwd, 5).catch(() => {
    throw new Problem("目录不可读");
  });
  const s = await stat(cwd);
  if (!s.isDirectory()) throw new Problem("请选择目录");
  return { cwd, dev: s.dev, ino: s.ino };
}

export async function projectTarget(value: string, base?: string) {
  let path = value.trim();
  if (
    (path.startsWith('"') && path.endsWith('"')) ||
    (path.startsWith("'") && path.endsWith("'"))
  )
    path = path.slice(1, -1);
  if (!path || /[\0\r\n]/.test(path)) throw new Problem("请输入有效的目标目录");
  if (path === "~" || path.startsWith("~/"))
    path = profile.homeDirectory + path.slice(1);
  if (!isAbsolute(path)) {
    if (!base) throw new Problem("相对路径需要已授权的当前项目");
    path = resolve(await authorized(base), path);
  }
  const { cwd } = await resolveProject(path);
  const available = await authorized(cwd).then(
    () => true,
    () => false,
  );
  return { cwd, available };
}
const suspended = new Set<string>();
export function suspend(path: string) {
  if (suspended.has(path)) throw new Problem("该项目正在移除");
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
    throw new Problem("请先添加并确认项目目录");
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
let writing = false;
export async function change(
  cwd: string,
  op: string,
  confirmed?: { dev: number; ino: number },
  worktreeOf?: string,
) {
  if (writing) throw new Problem("项目更新中");
  writing = true;
  try {
    const next = structuredClone(rows),
      i = next.findIndex((x) => x.cwd === cwd);
    if (op === "add") {
      const p = await resolveProject(cwd);
      if (p.cwd !== cwd || p.ino !== confirmed?.ino || p.dev !== confirmed.dev)
        throw new Problem("路径发生变化");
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
    } else if (i >= 0) {
      if (op === "remove") next.splice(i, 1);
      if (op === "pin") next[i].pinned = !next[i].pinned;
      if (op === "up" || op === "down") {
        const step = op === "up" ? -1 : 1;
        for (let j = i + step; j >= 0 && j < next.length; j += step) {
          if (next[j].pinned !== next[i].pinned) continue;
          [next[i], next[j]] = [next[j], next[i]];
          break;
        }
      }
    }
    await projectStore.update(() => next);
    rows = next;
    byPath = indexByPath();
    return projects();
  } finally {
    writing = false;
  }
}
