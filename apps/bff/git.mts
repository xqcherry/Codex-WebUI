import { spawn } from "node:child_process";
import { constants as f } from "node:fs";
import { lstat, open } from "node:fs/promises";
import { z } from "zod";
import { authorized } from "./projects.mts";
import { parts, browse } from "./files.mts";
import { Problem } from "./native.mts";

export const gitRequest = z.strictObject({
  cwd: z.string(),
  diff: z
    .strictObject({
      path: z.string().min(1),
      group: z.enum(["index", "work", "new"]),
    })
    .optional(),
});
const limit = 2 * 1024 * 1024;
// Only expose an immutable view of the registered directory. Mask repo config
// before Git starts: even a status read could otherwise execute clean filters.
async function readGit(cwd: string, args: string[]) {
  await authorized(cwd);
  const root = await open(cwd, f.O_DIRECTORY | f.O_NOFOLLOW);
  try {
    const st = await root.stat();
    await authorized(cwd);
    const current = await lstat(cwd);
    if (st.dev !== current.dev || st.ino !== current.ino)
      throw new Problem("项目目录已更换");
    const gitdir = "/proc/self/fd/" + root.fd + "/.git";
    if (
      !(await lstat(gitdir).then(
        (s) => s.isDirectory(),
        () => false,
      )) ||
      !(await lstat(gitdir + "/config").then(
        (s) => s.isFile(),
        () => false,
      ))
    )
      throw new Problem("此目录不是标准 Git 仓库根目录");
    return await new Promise<{ bytes: Buffer; truncated: boolean }>(
      (resolve, reject) => {
        const proc = spawn(
          "/usr/bin/bwrap",
          [
            "--unshare-all",
            "--die-with-parent",
            "--new-session",
            "--ro-bind",
            "/usr",
            "/usr",
            "--ro-bind",
            "/lib",
            "/lib",
            "--ro-bind",
            "/lib64",
            "/lib64",
            "--dev",
            "/dev",
            "--ro-bind",
            "/proc/self/fd/3",
            "/project",
            "--ro-bind-data",
            "0",
            "/project/.git/config",
            "--chdir",
            "/project",
            "/usr/bin/git",
            "--no-pager",
            "--no-optional-locks",
            "--literal-pathspecs",
            "-c",
            "core.fsmonitor=false",
            "-c",
            "core.hooksPath=/dev/null",
            "-c",
            "core.quotePath=false",
            ...args,
          ],
          {
            env: {
              PATH: "/usr/bin",
              GIT_CONFIG_NOSYSTEM: "1",
              GIT_CONFIG_GLOBAL: "/dev/null",
              GIT_TERMINAL_PROMPT: "0",
              GIT_ALLOW_PROTOCOL: "",
            },
            stdio: ["ignore", "pipe", "ignore", root.fd],
            timeout: 12000,
          },
        );
        const chunks: Buffer[] = [];
        let size = 0;
        proc.stdout!.on("data", (chunk: Buffer) => {
          if (size > limit) return;
          chunks.push(chunk.subarray(0, limit - size));
          size += chunk.length;
          if (size > limit) proc.kill();
        });
        const failed = () =>
          reject(
            new Problem("隔离读取 Git 失败，请检查 bubblewrap 和仓库状态"),
          );
        proc.once("error", failed);
        proc.once("close", (code) => {
          if (code !== 0 && size <= limit) return failed();
          resolve({ bytes: Buffer.concat(chunks), truncated: size > limit });
        });
      },
    );
  } finally {
    await root.close();
  }
}
export async function git({ cwd, diff }: z.infer<typeof gitRequest>) {
  if (diff) {
    parts(diff.path);
    if (diff.group === "new") {
      const file = await browse({ cwd, path: diff.path, mode: "preview" });
      if (file.binary) return { binary: true };
      const text = file.text || "";
      return {
        // A final newline terminates the preceding line; it is not an addition.
        text: text ? "+" + text.replace(/\n$/, "").replaceAll("\n", "\n+") : "",
        truncated: file.truncated,
      };
    }
    const { bytes, truncated } = await readGit(cwd, [
      "diff",
      "--no-ext-diff",
      "--no-textconv",
      "--no-color",
      "--no-renames",
      "--ignore-submodules=all",
      ...(diff.group === "index" ? ["--cached"] : []),
      "--",
      diff.path,
    ]);
    return { text: bytes.toString(), truncated };
  }
  const { bytes, truncated } = await readGit(cwd, [
    "status",
    "--porcelain=v1",
    "-z",
    "--untracked-files=all",
    "--no-renames",
    "--ignore-submodules=all",
  ]);
  const changes = [];
  for (const row of bytes.toString().split("\0").slice(0, -1)) {
    const path = row.slice(3);
    try {
      parts(path);
    } catch {
      continue;
    }
    if (row.startsWith("??")) changes.push({ group: "new", status: "?", path });
    else {
      if (row[0] !== " ")
        changes.push({ group: "index", status: row[0], path });
      if (row[1] !== " ") changes.push({ group: "work", status: row[1], path });
    }
  }
  return { changes, truncated };
}
