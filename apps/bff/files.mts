import { constants as f } from "node:fs";
import { open, readdir, lstat, type FileHandle } from "node:fs/promises";
import { authorized } from "./projects.mts";
import { Problem } from "./native.mts";
import { z } from "zod";
const sensitive =
  /^(?:\.(?:git|ssh|gnupg|aws|azure|kube|codex|docker|config|npmrc|pypirc|netrc|env.*)|auth\.json|credentials.*|id_(?:rsa|dsa|ecdsa|ed25519).*|.*\.(?:pem|key|p12|pfx|jks))$/i;
export function parts(path: string) {
  if (!path) return [];
  const names = path.split("/");
  if (
    names.some(
      (n) =>
        !n ||
        n === "." ||
        n === ".." ||
        sensitive.test(n) ||
        /[\x00-\x1f]/.test(n),
    )
  )
    throw new Problem("路径受保护");
  return names;
}
export const fileRequest = z.strictObject({
  cwd: z.string(),
  path: z.string().max(4096),
  mode: z.enum(["list", "preview"]),
});
export async function browse({ cwd, path, mode }: z.infer<typeof fileRequest>) {
  const names = parts(path);
  const flags = f.O_RDONLY | f.O_NOFOLLOW | f.O_NONBLOCK;
  const stack: FileHandle[] = [];
  try {
    await authorized(cwd);
    let handle = await open(cwd, flags | f.O_DIRECTORY);
    stack.push(handle);
    const root = await handle.stat();
    await authorized(cwd);
    const current = await lstat(cwd);
    if (current.dev !== root.dev || current.ino !== root.ino)
      throw new Problem("项目目录已改变");
    for (const [i, name] of names.entries()) {
      const dir = mode === "list" || i < names.length - 1;
      const child = "/proc/self/fd/" + handle.fd + "/" + name;
      const st = await lstat(child);
      if (
        st.dev !== root.dev ||
        !(dir ? st.isDirectory() : st.isFile() && st.nlink === 1)
      )
        throw new Problem("不支持链接、挂载点或特殊文件");
      handle = await open(child, flags | (dir ? f.O_DIRECTORY : 0));
      stack.push(handle);
      const checked = await handle.stat();
      if (checked.ino !== st.ino || checked.dev !== st.dev)
        throw new Problem("文件已改变");
    }
    if (mode === "list") {
      const entries = (
        await readdir("/proc/self/fd/" + handle.fd, { withFileTypes: true })
      )
        .filter(
          (e) => !sensitive.test(e.name) && (e.isFile() || e.isDirectory()),
        )
        .map((e) => ({ name: e.name, dir: e.isDirectory() }));
      return {
        entries: entries.sort(
          (a, b) =>
            Number(b.dir) - Number(a.dir) || a.name.localeCompare(b.name),
        ),
      };
    }
    if (!names.length) throw new Problem("请选择文件");
    const limit = 1024 * 1024;
    const data = Buffer.alloc(limit + 1);
    const { bytesRead } = await handle.read(data);
    const bytes = data.subarray(0, Math.min(limit, bytesRead));
    if (bytes.includes(0)) return { binary: true };
    try {
      return {
        text: new TextDecoder("utf-8", { fatal: true }).decode(bytes, {
          stream: bytesRead > limit,
        }),
        truncated: bytesRead > limit,
      };
    } catch {
      return { binary: true };
    }
  } finally {
    await Promise.all(stack.map((h) => h.close()));
  }
}
