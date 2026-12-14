import { realpath, stat } from "node:fs/promises";
import { store } from "./settings.mts";
import { homedir } from "node:os";
import { isAbsolute } from "node:path";
import { z } from "zod";
import { home } from "./runtime.mts";
import { Problem } from "./native.mts";
const schema = z.array(
  z.strictObject({
    cwd: z.string(),
    pinned: z.boolean(),
    dev: z.number(),
    ino: z.number(),
  }),
);
const projectStore = await store("projects", schema, []);
let rows = projectStore.get();
export async function resolveProject(path: string) {
  if (!isAbsolute(path)) throw new Problem("请输入绝对路径");
  const cwd = await realpath(path).catch(() => null);
  if (
    !cwd ||
    cwd === "/" ||
    cwd === homedir() ||
    cwd === home ||
    cwd.startsWith(home + "/") ||
    home.startsWith(cwd + "/")
  )
    throw new Problem("目录不可用或受保护");
  const s = await stat(cwd);
  if (!s.isDirectory()) throw new Problem("请选择目录");
  return { cwd, dev: s.dev, ino: s.ino };
}
export async function authorized(cwd: string) {
  const p = await resolveProject(cwd);
  if (
    p.cwd !== cwd ||
    !rows.some((r) => r.cwd === cwd && r.dev === p.dev && r.ino === p.ino)
  )
    throw new Problem("请先添加并确认项目目录");
  return cwd;
}
export const projects = () => rows.map(({ cwd, pinned }) => ({ cwd, pinned }));
let writing = false;
export async function change(cwd: string, op: string) {
  if (writing) throw new Problem("项目更新中");
  writing = true;
  try {
    const next = structuredClone(rows),
      i = next.findIndex((x) => x.cwd === cwd);
    if (op === "add") {
      const p = await resolveProject(cwd);
      if (p.cwd !== cwd) throw new Problem("路径发生变化");
      if (i >= 0) next.splice(i, 1);
      next.unshift({ ...p, pinned: false });
    } else if (i >= 0) {
      if (op === "remove") next.splice(i, 1);
      if (op === "pin") next[i].pinned = !next[i].pinned;
      if (op === "up" && i > 0) next.splice(i - 1, 0, ...next.splice(i, 1));
    }
    await projectStore.update(() => next);
    rows = next;
    return projects();
  } finally {
    writing = false;
  }
}
