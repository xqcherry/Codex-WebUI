import { constants } from "node:fs";
import { mkdir, open, realpath, type FileHandle } from "node:fs/promises";
import { join } from "node:path";
import { withHandle } from "./files.mts";
import { Problem } from "./native.mts";

export const handlePath = (fd: FileHandle) => "/proc/self/fd/" + fd.fd;
export const absent = (e: unknown) =>
  (e as NodeJS.ErrnoException)?.code === "ENOENT";

// The file browser still rejects .codex. Only these audited project resources
// resolve relative to an authorized root via retained, same-device descriptors.
export async function withProjectDotCodex<T>(
  cwd: string,
  children: [] | ["agents"] | ["hooks"],
  create: boolean,
  fn: (dir: FileHandle) => Promise<T>,
) {
  return withHandle(cwd, "", "list", async (root) => {
    const handles: FileHandle[] = [];
    let fd = root;
    let resolved = cwd;
    const device = (await root.stat()).dev;
    try {
      for (const component of [".codex", ...children]) {
        const path = join(handlePath(fd), component);
        resolved = join(resolved, component);
        if (create)
          await mkdir(path, { mode: 0o700 }).catch((e) => {
            if (e.code !== "EEXIST") throw e;
          });
        const next = await open(
          path,
          constants.O_RDONLY | constants.O_DIRECTORY | constants.O_NOFOLLOW,
        ).catch((e) => {
          if (!create && absent(e)) return undefined;
          throw new Problem("filesystem.extensionDirectory");
        });
        if (!next) return undefined;
        handles.push(next);
        const st = await next.stat();
        if (
          st.dev !== device ||
          st.uid !== process.getuid?.() ||
          st.mode & 0o002 ||
          (await realpath(handlePath(next))) !== resolved
        )
          throw new Problem("filesystem.extensionDirectory");
        fd = next;
      }
      return await fn(fd);
    } finally {
      await Promise.all(handles.map((handle) => handle.close()));
    }
  });
}
