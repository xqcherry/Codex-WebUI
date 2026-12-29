import { constants as f } from "node:fs";
import { lstat, realpath, open } from "node:fs/promises";
import { dirname, basename, resolve, join } from "node:path";
import { authorized } from "./projects.mts";
import { Problem } from "./native.mts";
async function pointer(path: string) {
  const handle = await open(path, f.O_RDONLY | f.O_NOFOLLOW | f.O_NONBLOCK);
  try {
    const st = await handle.stat();
    if (!st.isFile() || st.nlink !== 1 || st.size > 8192)
      throw new Problem("git.worktreeLink");
    return (await handle.readFile("utf8")).replace(/\r?\n$/, "");
  } finally {
    await handle.close();
  }
}
// A gitfile alone never grants access to another directory. Both projects
// must be registered, and Git's two pointers must describe the same pair.
export async function repository(cwd: string) {
  await authorized(cwd);
  const dot = join(cwd, ".git");
  const st = await lstat(dot).catch(() => null);
  if (st?.isDirectory()) return { main: cwd, common: dot, admin: dot, id: "" };
  if (!st?.isFile()) throw new Problem("git.notRepository");
  const line = await pointer(dot);
  if (!line.startsWith("gitdir: ")) throw new Problem("git.worktreePointer");
  const admin = resolve(cwd, line.slice(8)),
    id = basename(admin),
    common = dirname(dirname(admin)),
    main = dirname(common);
  if (
    basename(common) !== ".git" ||
    basename(dirname(admin)) !== "worktrees" ||
    /[\x00-\x1f]/.test(id)
  )
    throw new Problem("git.worktreeUnsupported");
  await authorized(main);
  if (
    (await realpath(admin)) !== admin ||
    !(await lstat(admin)).isDirectory() ||
    resolve(admin, await pointer(join(admin, "gitdir"))) !== dot ||
    resolve(admin, await pointer(join(admin, "commondir"))) !== common
  )
    throw new Problem("git.worktreeMismatch");
  return { main, common, admin, id };
}
