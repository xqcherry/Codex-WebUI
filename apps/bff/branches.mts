import { repository } from "./repository.mts";
import { z } from "zod";
import { readGit, git, configPairs } from "./git.mts";
import { hash } from "./runtime.mts";
import { Problem } from "./native.mts";
import { parts } from "./files.mts";
import { constants as f } from "node:fs";
import {
  open,
  copyFile,
  rename,
  unlink,
  mkdtemp,
  rm,
  readFile,
  lstat,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { authorized } from "./projects.mts";

const cwd = z.string(),
  oid = z.string().regex(/^[a-f0-9]{40}$/),
  name = z.string().min(1).max(512);
export const branchRequest = z.strictObject({
  cwd,
  op: z.enum(["create", "switch", "rename", "delete"]),
  source: name,
  destination: name.optional(),
  expected: z.string().length(64),
});
export const historyRequest = z.strictObject({
  cwd,
  tip: oid,
  skip: z.number().int().min(0).max(1000000).optional(),
});
export const compareRequest = z.strictObject({
  cwd,
  tip: oid,
  base: oid.optional(),
  path: z.string().min(1).max(4096).optional(),
});

async function output(cwd: string, args: string[]) {
  const { bytes, truncated } = await readGit(cwd, args);
  if (truncated) throw new Problem("git.outputLimit");
  return bytes.toString();
}
export async function branches(cwd: string) {
  const raw = await output(cwd, [
    "for-each-ref",
    "--sort=-committerdate",
    "--format=%(refname)%00%(objectname)%00%(symref)",
    "refs/heads/",
    "refs/remotes/",
  ]);
  const refs = raw
    .trimEnd()
    .split("\n")
    .flatMap((row) => {
      const [ref, id, sym] = row.split("\0");
      if (!id || sym || ref.includes("\ufffd") || !oid.safeParse(id).success)
        return [];
      const remote = ref.startsWith("refs/remotes/");
      return [
        { name: ref.replace(/^refs\/(heads|remotes)\//, ""), ref, id, remote },
      ];
    });
  const { repo } = await git({ cwd });
  const status = await output(cwd, [
    "status",
    "--porcelain=v2",
    "-z",
    "--untracked-files=all",
    "--no-renames",
  ]);
  const expected = hash(
    JSON.stringify([cwd, repo, raw, status, await configPairs(cwd)]),
  );
  return {
    refs,
    head: repo?.head,
    branch: repo?.branch,
    dirty: !!status,
    expected,
  };
}

export async function history(a: z.infer<typeof historyRequest>) {
  const text = await output(a.cwd, [
    "log",
    "--no-decorate",
    "--no-show-signature",
    "-z",
    "--format=%H%x00%P%x00%an%x00%aI%x00%s",
    "--max-count=31",
    "--skip=" + (a.skip ?? 0),
    a.tip + "^{commit}",
    "--",
  ]);
  const fields = text.split("\0");
  const commits = [];
  for (let i = 0; i + 4 < fields.length; i += 5) {
    const [id, parents, author, date, subject] = fields.slice(i, i + 5);
    commits.push({
      id,
      parents: parents ? parents.split(" ") : [],
      author,
      date,
      subject,
    });
  }
  return { commits: commits.slice(0, 30), more: commits.length > 30 };
}
export async function compare(a: z.infer<typeof compareRequest>) {
  const { cwd, base, tip, path } = a;
  const args = base
    ? ["diff", base + "^{commit}", tip + "^{commit}"]
    : [
        "diff-tree",
        "--root",
        "--no-commit-id",
        "-r",
        "--first-parent",
        "-m",
        tip + "^{commit}",
      ];
  args.push(
    "--no-renames",
    "--no-color",
    "--no-textconv",
    "--no-ext-diff",
    "--ignore-submodules=all",
  );
  if (path) {
    parts(path);
    const { bytes, truncated } = await readGit(cwd, [
      ...args,
      "-p",
      "--",
      path,
    ]);
    return { text: bytes.toString(), truncated };
  }
  const fields = (
    await output(cwd, [...args, "--name-status", "-z", "--"])
  ).split("\0");
  const files = [];
  let hidden = false;
  for (let i = 0; i + 1 < fields.length; i += 2) {
    const path = fields[i + 1];
    try {
      if (path.includes("\ufffd") || !parts(path).length) {
        hidden = true;
        continue;
      }
      files.push({ status: fields[i], path });
    } catch {
      hidden = true;
    }
  }
  const description = base
    ? undefined
    : await output(cwd, [
        "show",
        "--no-patch",
        "--no-show-signature",
        "--format=%B",
        tip + "^{commit}",
        "--",
      ]);
  return { files, hidden, description };
}

async function metadata(cwd: string, source: string, destination?: string) {
  const repo = await open(
    (await repository(cwd)).common,
    f.O_DIRECTORY | f.O_NOFOLLOW,
  );
  let temp = "";
  const dir = "/proc/self/fd/" + repo.fd,
    config = dir + "/config",
    lockPath = config + ".lock";
  let lock,
    installed = false;
  try {
    await authorized(cwd);
    lock = await open(lockPath, "wx", 0o600).catch(() => {
      throw new Problem("git.configBusy");
    });
    const st = await lstat(config);
    if (
      !st.isFile() ||
      st.nlink !== 1 ||
      st.size > 2 * 1024 * 1024 ||
      st.uid !== process.getuid!()
    )
      throw new Problem("git.configOwner");
    const pairs = await configPairs(cwd);
    if (
      destination &&
      pairs.some(([key]) => key.startsWith("branch." + destination + "."))
    )
      throw new Problem("git.branchConfigured");
    const hasSection = pairs.some(
      ([key]) => key.slice(0, key.lastIndexOf(".")) === "branch." + source,
    );
    if (hasSection) {
      temp = await mkdtemp(join(tmpdir(), "webui-branch-"));
      await copyFile(config, join(temp, "config"));
      await readGit(
        cwd,
        [
          "config",
          "--file",
          "/stage/config",
          "--no-includes",
          ...(destination
            ? ["--rename-section", "branch." + source, "branch." + destination]
            : ["--remove-section", "branch." + source]),
        ],
        { stage: temp },
      );
      await lock.writeFile(await readFile(join(temp, "config")));
      await lock.chmod(st.mode & 0o777);
      await lock.sync();
    }
    // Native branch commands maintain reflogs and linked worktree checks.
    // The real config is locked and masked. Verify the ref move separately
    // because Git also tries to rename the masked config after moving refs.
    const before = await output(cwd, [
      "rev-parse",
      "--verify",
      "refs/heads/" + source,
    ]);
    try {
      await readGit(
        cwd,
        [
          "branch",
          ...(destination ? ["-m", source, destination] : ["-d", source]),
        ],
        { write: "refs" },
      );
    } catch (e) {
      const refs = await branches(cwd);
      if (refs.refs.some((r) => !r.remote && r.name === source)) throw e;
      if (
        destination &&
        !refs.refs.some(
          (r) => !r.remote && r.name === destination && r.id === before.trim(),
        )
      )
        throw e;
    }
    if (hasSection) {
      await rename(lockPath, config);
      installed = true;
    }
  } finally {
    if (lock) {
      await lock.close();
      if (!installed) await unlink(lockPath);
    }
    if (temp) await rm(temp, { recursive: true, force: true });
    await repo.close();
  }
}

export async function branchAction(a: z.infer<typeof branchRequest>) {
  const { cwd, op, source, destination } = a;
  const state = await branches(cwd);
  if (a.expected !== state.expected) throw new Problem("git.checkoutChanged");
  const selected = state.refs.find((r) => r.ref === source);
  if (
    !selected ||
    selected.name.startsWith("-") ||
    (selected.remote && op !== "create")
  )
    throw new Problem("git.branchRequired");
  if (op === "create" || op === "rename") {
    if (
      !destination ||
      destination.startsWith("-") ||
      destination === "HEAD" ||
      state.refs.some((r) => !r.remote && r.name === destination)
    )
      throw new Problem("git.branchUnavailable");
    await readGit(cwd, ["check-ref-format", "refs/heads/" + destination]).catch(
      () => {
        throw new Problem("git.invalidBranch");
      },
    );
  }
  if (op === "create")
    await readGit(cwd, ["branch", "--no-track", destination!, selected.id], {
      write: "refs",
    });
  else if (op === "switch")
    await readGit(
      cwd,
      [
        "checkout",
        "--no-guess",
        "--no-overwrite-ignore",
        "--no-recurse-submodules",
        selected.name,
      ],
      { write: "tree" },
    );
  else {
    if (op === "delete" && selected.name === state.branch)
      throw new Problem("git.currentBranch");
    await metadata(
      cwd,
      selected.name,
      op === "rename" ? destination : undefined,
    );
  }
  return branches(cwd);
}
