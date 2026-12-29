import { mkdir, lstat, open, rename, unlink } from "node:fs/promises";
import { constants } from "node:fs";
import { join } from "node:path";
import { z } from "zod";
import { home, secret } from "./runtime.mts";
import { Problem } from "./native.mts";
const dir = join(home, "webui");
await mkdir(dir, { recursive: true, mode: 0o700 });
const st = await lstat(dir);
if (!st.isDirectory() || st.uid !== process.getuid!() || st.mode & 0o077)
  throw Error("项目配置目录权限异常");
type Name =
  "thread-pins" | "plan-links" | "projects" | "preview-roots" | "preferences" | "automations" | "environments" | "network" | "expressions";
async function read(name: Name) {
  const handle = await open(
    join(dir, name + ".json"),
    constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK,
  ).catch((e) => {
    if (e.code === "ENOENT") return null;
    throw e;
  });
  if (!handle) return;
  try {
    const s = await handle.stat();
    if (
      !s.isFile() ||
      s.uid !== process.getuid!() ||
      s.nlink !== 1 ||
      s.mode & 0o077 ||
      s.size > 4 * 1024 * 1024
    )
      throw Error("偏好文件权限或大小异常");
    return await handle.readFile("utf8");
  } finally {
    await handle.close();
  }
}
async function atomic(path: string, body: string) {
  const tmp = path + "." + secret();
  const h = await open(tmp, "wx", 0o600);
  try {
    try {
      await h.writeFile(body);
      await h.sync();
    } finally {
      await h.close();
    }
    await rename(tmp, path);
  } finally {
    await unlink(tmp).catch(() => {});
  }
}
export async function store<T>(name: Name, schema: z.ZodType<T>, defaults: T) {
  const file = join(dir, name + ".json");
  let previous = await read(name);
  let value = defaults,
    locked = false;
  if (previous !== undefined) {
    try {
      const data = JSON.parse(previous);
      // First development builds stored a bare array.
      value = schema.parse(
        name === "projects" && Array.isArray(data)
          ? data
          : z
              .strictObject({ version: z.literal(1), value: z.unknown() })
              .parse(data).value,
      );
    } catch {
      locked = true;
      console.error(name + ": 未知版本或格式损坏，保持原件只读");
    }
  }
  let queue = Promise.resolve();
  function update(fn: (current: T) => T) {
    const task = queue.then(async () => {
      if (locked || (await read(name)) !== previous)
        throw new Problem("设置已被外部修改或版本不兼容，已保留原件");
      const next = schema.parse(fn(value));
      const body = JSON.stringify({ version: 1, value: next });
      if (body === previous) return;
      if (Buffer.byteLength(body) > 4 * 1024 * 1024)
        throw new Problem("设置文件容量不足，已保留原件");
      if (previous !== undefined) await atomic(file + ".bak", previous);
      await atomic(file, body);
      const d = await open(dir, "r");
      try {
        await d.sync();
      } finally {
        await d.close();
      }
      value = next;
      previous = body;
    });
    queue = task.catch(() => {});
    return task;
  }
  return { get: () => value, update, locked };
}
const preferences = z.strictObject({
  maxConcurrentTasks: z.int().nonnegative().optional(),
  theme: z.enum(["light", "dark", "system"]),
  left: z.number().int().min(208).max(380),
  right: z.number().int().min(320).max(640),
});
const prefs = await store("preferences", preferences, {
  theme: "system",
  left: 264,
  right: 400,
});
export function maxConcurrentTasks() {
  return prefs.get().maxConcurrentTasks ?? 0;
}
export async function settings(body: unknown) {
  const patch = preferences.partial().parse(body);
  if (Object.keys(patch).length)
    await prefs.update((old) => ({ ...old, ...patch }));
  return {
    ...prefs.get(),
    maxConcurrentTasks: maxConcurrentTasks(),
    locked: prefs.locked,
  };
}
