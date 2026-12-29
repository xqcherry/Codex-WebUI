import { repository } from "./repository.mts";
import { spawn } from "node:child_process";
import { constants as f } from "node:fs";
import { createHash } from "node:crypto";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import {
  lstat,
  open,
  mkdtemp,
  readFile,
  writeFile,
  rm,
  unlink,
  rename,
  copyFile,
} from "node:fs/promises";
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
// Repository settings stay masked, even for writes. Only typed server actions
// opt in to a writable metadata directory, worktree or specific transport.
export type Transport = {
  protocol: "https" | "ssh" | "file";
  remoteFd?: number;
  push?: boolean;
};
type Options = {
  worktreeParent?: string;
  configOnly?: boolean;
  stashPush?: boolean;
  stage?: string;
  write?: "refs" | "tree";
  transport?: Transport;
};
export async function readGit(
  cwd: string,
  args: string[],
  {
    configOnly,
    stage,
    write,
    transport,
    stashPush,
    worktreeParent,
  }: Options = {},
) {
  const layout = await repository(cwd);
  const project = worktreeParent ? cwd : "/project";
  const meta = layout.id ? "/common" : project + "/.git";
  const root = await open(cwd, f.O_DIRECTORY | f.O_NOFOLLOW);
  let common;

  try {
    const st = await root.stat();
    await authorized(cwd);
    const current = await lstat(cwd);
    if (st.dev !== current.dev || st.ino !== current.ino)
      throw new Problem("git.projectChanged");
    common = await open(
      layout.id ? layout.common : "/proc/self/fd/" + root.fd + "/.git",
      f.O_DIRECTORY | f.O_NOFOLLOW,
    );
    const gitdir = "/proc/self/fd/" + common.fd;
    const source = "/proc/self/fd/6";
    const commonFd = common.fd;
    if (
      !(await common.stat().then(
        (s) => s.isDirectory(),
        () => false,
      )) ||
      !(await lstat(gitdir + "/config").then(
        (s) => s.isFile(),
        () => false,
      ))
    )
      throw new Problem("git.notRepository");
    if (stage && !(await lstat(gitdir + "/objects")).isDirectory())
      throw new Problem("git.objectDirectory");
    const network = transport && transport.protocol !== "file";
    const ssh = transport?.protocol === "ssh";
    const mounts: string[] = [];
    if (worktreeParent) mounts.push("--bind", worktreeParent, worktreeParent);
    if (transport) mounts.push("--ro-bind", "/bin/sh", "/bin/sh");
    if (network) {
      mounts.push("--share-net");
      for (const file of [
        "/etc/resolv.conf",
        "/etc/hosts",
        "/etc/nsswitch.conf",
        "/etc/ssl/certs",
      ])
        mounts.push("--ro-bind", file, file);
    }
    if (ssh) {
      const hosts = join(homedir(), ".ssh/known_hosts"),
        agent = process.env.SSH_AUTH_SOCK;
      if (
        !agent ||
        !(await lstat(agent).catch(() => null))?.isSocket() ||
        !(await lstat(hosts).catch(() => null))?.isFile()
      )
        throw new Problem("git.sshUnavailable");
      mounts.push(
        "--ro-bind",
        agent,
        "/agent",
        "--ro-bind",
        hosts,
        "/known_hosts",
        "--ro-bind",
        "/etc/passwd",
        "/etc/passwd",
      );
    }
    if (transport?.remoteFd !== undefined)
      mounts.push(
        transport.push ? "--bind" : "--ro-bind",
        "/proc/self/fd/4",
        "/remote",
        "--ro-bind-data",
        "5",
        "/remote/config",
      );
    return await new Promise<{ bytes: Buffer; truncated: boolean }>(
      (resolve, reject) => {
        const proc = spawn(
          "/usr/bin/bwrap",
          [
            "--unshare-all",
            ...mounts,
            "--die-with-parent",
            "--new-session",
            "--ro-bind",
            "/usr",
            "/usr",
            "--ro-bind",
            "/lib",
            "/lib",
            "--ro-bind-try",
            "/lib64",
            "/lib64",
            "--dev",
            "/dev",
            write === "tree" ? "--bind" : "--ro-bind",
            "/proc/self/fd/3",
            project,
            ...(layout.id || write === "refs" || args[0] === "update-ref"
              ? [
                  write || args[0] === "update-ref" ? "--bind" : "--ro-bind",
                  source,
                  meta,
                ]
              : []),
            ...(stage
              ? [
                  "--bind",
                  stage,
                  "/stage",
                  "--bind",
                  source + "/objects",
                  meta + "/objects",
                ]
              : []),
            ...(configOnly
              ? ["--ro-bind", source + "/config", "/settings"]
              : []),
            "--ro-bind-data",
            "0",
            meta + "/config",
            "--chdir",
            project,
            "/usr/bin/git",
            "--no-pager",
            "--no-optional-locks",
            // stash push -u uses the internal :/ pathspec to clean saved files.
            // No user pathspecs are accepted for this one command.
            ...(stashPush ? [] : ["--literal-pathspecs"]),
            "-c",
            "core.fsmonitor=false",
            "-c",
            "core.hooksPath=/dev/null",
            "-c",
            "core.quotePath=false",
            "-c",
            "http.followRedirects=false",
            "-c",
            "maintenance.auto=false",
            "-c",
            "gc.auto=0",
            ...args,
          ],
          {
            env: {
              PATH: "/usr/bin",
              GIT_CONFIG_NOSYSTEM: "1",
              GIT_CONFIG_GLOBAL: "/dev/null",
              GIT_TERMINAL_PROMPT: "0",
              GIT_ALLOW_PROTOCOL: transport?.protocol ?? "",
              GIT_NO_REPLACE_OBJECTS: "1",
              GIT_EDITOR: "/usr/bin/true",
              GIT_SEQUENCE_EDITOR: "/usr/bin/true",
              LC_ALL: "C",
              ...(ssh
                ? {
                    SSH_AUTH_SOCK: "/agent",
                    GIT_SSH_COMMAND:
                      "/usr/bin/ssh -F /dev/null -o BatchMode=yes -o StrictHostKeyChecking=yes -o UserKnownHostsFile=/known_hosts",
                  }
                : {}),
              ...(layout.id
                ? {
                    GIT_DIR: meta + "/worktrees/" + layout.id,
                    GIT_WORK_TREE: project,
                  }
                : {}),
              ...(stage ? { GIT_INDEX_FILE: "/stage/index" } : {}),
            },
            stdio: [
              "ignore",
              "pipe",
              "pipe",
              root.fd,
              transport?.remoteFd ?? "ignore",
              transport?.remoteFd !== undefined ? "pipe" : "ignore",
              commonFd,
            ],
            timeout: transport ? 120000 : 12000,
          },
        );
        if (transport?.remoteFd !== undefined) {
          const stream = proc.stdio.at(5) as import("node:stream").Writable;
          stream.on("error", () => {});
          stream.end("[core]\n bare = true\n hooksPath = /dev/null\n");
        }
        const chunks: Buffer[] = [];
        let size = 0;
        proc.stdout!.on("data", (chunk: Buffer) => {
          if (size > limit) return;
          chunks.push(chunk.subarray(0, limit - size));
          size += chunk.length;
          if (size > limit) proc.kill();
        });
        let diagnostic = "";
        proc.stderr!.on("data", (chunk) => {
          if (diagnostic.length < 8192) diagnostic += chunk.toString();
        });
        const failed = () =>
          reject(
            new Problem(
              /non-fast-forward|fetch first|failed to push|Not possible to fast-forward/i.test(
                diagnostic,
              )
                ? "git.diverged"
                : /not fully merged/i.test(diagnostic)
                  ? "git.unmerged"
                  : /already checked out|used by worktree/i.test(diagnostic)
                    ? "git.branchInUse"
                    : /would be overwritten/i.test(diagnostic)
                      ? "git.overwrite"
                      : /couldn't find remote ref/.test(diagnostic)
                        ? "git.remoteBranchMissing"
                        : /authentication|permission denied|could not read username|host key verification/i.test(
                              diagnostic,
                            )
                          ? "git.remoteAuth"
                          : transport
                            ? "git.syncUnknown"
                            : stage || write || args[0] === "update-ref"
                              ? "git.writeUnknown"
                              : "git.readFailed",
            ),
          );
        proc.once("error", failed);
        proc.once("close", (code) => {
          if (code !== 0 && (size <= limit || write || transport || stage))
            return failed();
          resolve({ bytes: Buffer.concat(chunks), truncated: size > limit });
        });
      },
    );
  } finally {
    await common?.close();
    await root.close();
  }
}
// Parse config as data, without includes. Never load repository hooks, credentials,
// URLs or filters; only pass tracking names and fetch mappings back to status.
export async function configPairs(cwd: string) {
  const { bytes, truncated } = await readGit(
    cwd,
    ["config", "--no-includes", "--null", "--list", "--file", "/settings"],
    { configOnly: true },
  );
  if (truncated) throw new Problem("git.configLimit");
  const pairs: [string, string][] = [];
  for (const pair of bytes.toString().split("\0")) {
    const at = pair.indexOf("\n");
    if (at === -1) continue;
    const k = pair.slice(0, at),
      v = pair.slice(at + 1);
    pairs.push([k, v]);
  }
  return pairs;
}
async function tracking(cwd: string) {
  const flags: string[] = [];
  for (const [k, v] of await configPairs(cwd)) {
    if (!/^(branch\..+\.(remote|merge)|remote\..+\.fetch)$/.test(k)) continue;
    if (/[\x00-\x20=]/.test(k + v) || k.length + v.length > 4096) continue;
    flags.push("-c", k + "=" + v);
  }
  return flags;
}
async function inspect({ cwd, diff }: z.infer<typeof gitRequest>) {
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
        version: file.version,
      };
    }
    const { bytes, truncated } = await readGit(cwd, [
      "diff",
      "--no-ext-diff",
      "--no-textconv",
      "--no-color",
      "--no-renames",
      "--full-index",
      "--ignore-submodules=all",
      ...(diff.group === "index" ? ["--cached"] : []),
      "--",
      diff.path,
    ]);
    return { text: bytes.toString(), truncated };
  }
  const { bytes, truncated } = await readGit(cwd, [
    ...(await tracking(cwd)),
    "status",
    "--porcelain=v2",
    "--branch",
    "-z",
    "--untracked-files=all",
    "--no-renames",
    "--ignore-submodules=all",
  ]);
  const changes = [];
  const repo: {
    head?: string;
    branch?: string;
    upstream?: string;
    ahead?: number;
    behind?: number;
  } = {};
  for (const row of bytes.toString().split("\0").slice(0, -1)) {
    if (row.startsWith("# ")) {
      const [, field, ...rest] = row.split(" ");
      const value = rest.join(" ");
      if (field === "branch.oid" && value !== "(initial)") repo.head = value;
      if (field === "branch.head" && value !== "(detached)")
        repo.branch = value;
      if (field === "branch.upstream") repo.upstream = value;
      if (field === "branch.ab" && /^\+\d+ -\d+$/.test(value)) {
        repo.ahead = Number(rest[0]);
        repo.behind = Math.abs(Number(rest[1]));
      }
      continue;
    }
    const kind = row[0];
    if (!["1", "u", "?"].includes(kind)) continue;
    const path = row
      .split(" ")
      .slice(kind === "1" ? 8 : kind === "u" ? 10 : 1)
      .join(" ");
    try {
      if (!parts(path).length) continue;
    } catch {
      continue;
    }
    if (kind === "?") changes.push({ group: "new", status: "?", path });
    else if (kind === "u")
      changes.push({ group: "conflict", status: row.slice(2, 4), path });
    else {
      if (row[2] !== ".")
        changes.push({ group: "index", status: row[2], path });
      if (row[3] !== ".") changes.push({ group: "work", status: row[3], path });
    }
  }
  return { changes, truncated, repo };
}

const patchRequest = gitRequest.shape.diff.unwrap();
export const stageRequest = z.strictObject({
  cwd: z.string(),
  diff: patchRequest,
  expected: z.string().regex(/^[a-f0-9]{64}$/),
  hunk: z.number().int().nonnegative().optional(),
});
function chunks(text: string) {
  const [meta, ...hunks] = text.split(
    /(?=^@@ -\d+(?:,\d+)? \+\d+(?:,\d+)? @@)/m,
  );
  return { meta, hunks };
}
async function snapshot(cwd: string, diff: z.infer<typeof patchRequest>) {
  const status = await inspect({ cwd });
  const change = status.changes?.find(
    (c) => c.path === diff.path && c.group === diff.group,
  );
  const result = await inspect({ cwd, diff });
  if (!change) return result;
  const text = result.text ?? "";
  if (
    result.truncated ||
    result.binary ||
    text.includes("\ufffd") ||
    /^(Binary files |Submodule )/m.test(text)
  )
    return result;
  const { meta, hunks } = chunks(text);
  const split =
    change.status === "M" && !/^((old|new) mode |diff --cc )/m.test(meta);
  const index = await readGit(cwd, [
    "ls-files",
    "--stage",
    "-z",
    "--",
    diff.path,
  ]);
  const expected = createHash("sha256")
    .update(index.bytes)
    .update(JSON.stringify([diff, status.repo, change, text, result.version]))
    .digest("hex");
  return { ...result, expected, hunkCount: split ? hunks.length : 0 };
}
export async function git({ cwd, diff }: z.infer<typeof gitRequest>) {
  return diff ? snapshot(cwd, diff) : inspect({ cwd });
}

// The working tree stays read-only. Git writes only loose objects and a private
// alternate index; install it under Git's exclusive lock after rechecking state.
export async function stage(a: z.infer<typeof stageRequest>) {
  const { cwd, diff, expected, hunk } = a;
  await authorized(cwd);
  parts(diff.path);
  const root = await open(cwd, f.O_DIRECTORY | f.O_NOFOLLOW);
  try {
    await authorized(cwd);
    const st = await root.stat(),
      current = await lstat(cwd);
    if (st.dev !== current.dev || st.ino !== current.ino)
      throw new Problem("git.projectChanged");
    const repo = await open(
      (await repository(cwd)).admin,
      f.O_DIRECTORY | f.O_NOFOLLOW,
    );
    try {
      const dir = "/proc/self/fd/" + repo.fd;
      const lock = await open(dir + "/index.lock", "wx", 0o600).catch(() => {
        throw new Problem("git.indexBusy");
      });
      let installed = false,
        temp = "";
      try {
        const check = async () => {
          const result = await snapshot(cwd, diff);
          if (!("expected" in result) || expected !== result.expected)
            throw new Problem("git.changed");
          return result;
        };
        const result = await check();
        temp = await mkdtemp(join(tmpdir(), "webui-index-"));
        const index = dir + "/index";
        const previous = await lstat(index).catch((e) => {
          if (e.code !== "ENOENT") throw e;
        });
        if (previous) {
          if (
            !previous.isFile() ||
            previous.nlink !== 1 ||
            previous.size > 128 * 1024 * 1024
          )
            throw new Problem("git.invalidIndex");
          await copyFile(index, join(temp, "index"));
        }
        const reverse = diff.group === "index";
        let args = reverse
          ? ["reset", "-q", "--", diff.path]
          : ["add", "--", diff.path];
        if (hunk !== undefined) {
          if (hunk >= result.hunkCount) throw new Problem("git.hunkRequired");
          const { meta, hunks } = chunks(result.text ?? "");
          await writeFile(join(temp, "selected.patch"), meta + hunks[hunk]);
          args = [
            "apply",
            "--cached",
            "--whitespace=nowarn",
            ...(reverse ? ["--reverse"] : []),
            "/stage/selected.patch",
          ];
        }
        await readGit(cwd, args, { stage: temp });
        const bytes = await readFile(join(temp, "index"));
        if (bytes.toString("ascii", 0, 4) !== "DIRC")
          throw new Problem("git.temporaryIndex");
        await lock.writeFile(bytes);
        await lock.sync();
        await check();
        await rename(dir + "/index.lock", index);
        installed = true;
        return {};
      } finally {
        await lock.close();
        if (!installed) await unlink(dir + "/index.lock").catch(() => {});
        if (temp) await rm(temp, { recursive: true, force: true });
      }
    } finally {
      await repo.close();
    }
  } finally {
    await root.close();
  }
}

export const commitRequest = z.strictObject({
  cwd: z.string(),
  expected: z.string().regex(/^[a-f0-9]{64}$/),
  name: z
    .string()
    .trim()
    .min(1)
    .max(128)
    .regex(/^[^<>\p{Cc}]+$/u),
  email: z
    .string()
    .trim()
    .max(254)
    .regex(/^[^<>@\s\p{Cc}]+@[^<>@\s\p{Cc}]+$/u),
  message: z
    .string()
    .trim()
    .min(1)
    .max(10000)
    .refine((v) => !v.includes("\0")),
});
export async function commitPreview(cwd: string) {
  const status = await inspect({ cwd });
  const branch = status.repo?.branch,
    head = status.repo?.head;
  if (!branch || branch.includes("\ufffd"))
    throw new Problem("git.localBranchRequired");
  if (status.truncated || status.changes?.some((c) => c.group === "conflict"))
    throw new Problem("git.conflict");
  const { bytes, truncated } = await readGit(cwd, [
    "diff",
    "--cached",
    "--raw",
    "--no-abbrev",
    "-z",
    "--no-renames",
    "--no-ext-diff",
    "--no-textconv",
  ]);
  if (truncated || !bytes.length) throw new Problem("git.noStagedChanges");
  const fields = bytes.toString().split("\0").slice(0, -1);
  const files: string[] = [];
  for (let i = 1; i < fields.length; i += 2) {
    const path = fields[i];
    if (path.includes("\ufffd") || !parts(path).length)
      throw new Problem("git.indexPath");
    files.push(path);
  }
  const expected = createHash("sha256")
    .update(JSON.stringify([cwd, branch, head]))
    .update(bytes)
    .digest("hex");
  return { expected, files, branch, head };
}
export async function commit(a: z.infer<typeof commitRequest>) {
  const { cwd, expected } = a;
  const check = async () => {
    const preview = await commitPreview(cwd);
    if (preview.expected !== expected) throw new Problem("git.stagedChanged");
    return preview;
  };
  const { branch, head } = await check();
  const repo = await open(
    (await repository(cwd)).admin,
    f.O_DIRECTORY | f.O_NOFOLLOW,
  );
  const dir = "/proc/self/fd/" + repo.fd;
  try {
    await authorized(cwd);
    const lock = await open(dir + "/index.lock", "wx", 0o600).catch(() => {
      throw new Problem("git.indexLocked");
    });
    let temp = "";
    try {
      await check();
      for (const name of [
        "MERGE_HEAD",
        "CHERRY_PICK_HEAD",
        "REVERT_HEAD",
        "rebase-merge",
        "rebase-apply",
        "sequencer",
      ]) {
        const exists = await lstat(dir + "/" + name).then(
          () => true,
          (e) => e.code !== "ENOENT",
        );
        if (exists) throw new Problem("git.busy");
      }
      const index = await lstat(dir + "/index");
      if (
        !index.isFile() ||
        index.nlink !== 1 ||
        index.size > 128 * 1024 * 1024
      )
        throw new Problem("git.indexLimit");
      temp = await mkdtemp(join(tmpdir(), "webui-commit-"));
      await copyFile(dir + "/index", join(temp, "index"));
      const create = async (args: string[]) => {
        const oid = (await readGit(cwd, args, { stage: temp })).bytes
          .toString()
          .trim();
        if (!/^[a-f0-9]{40}$/.test(oid)) throw new Problem("git.objectWrite");
        return oid;
      };
      const identity = [
        "-c",
        "user.name=" + a.name,
        "-c",
        "user.email=" + a.email,
      ];
      const tree = await create(["write-tree"]);
      const oid = await create([
        ...identity,
        "commit-tree",
        tree,
        ...(head ? ["-p", head] : []),
        "-m",
        a.message,
      ]);
      await check();
      await readGit(cwd, [
        "update-ref",
        "--no-deref",
        "-m",
        "commit: " + oid.slice(0, 10),
        "refs/heads/" + branch,
        oid,
        head ?? "0".repeat(40),
      ]);
      return { oid, branch };
    } finally {
      await lock.close();
      await unlink(dir + "/index.lock");
      if (temp) await rm(temp, { recursive: true, force: true });
    }
  } finally {
    await repo.close();
  }
}
