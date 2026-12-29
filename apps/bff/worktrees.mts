import {
  createIssue,
  type IssueCode,
} from "../../packages/protocol/src/issues.mts";
import { legacyMessage } from "./problem.mts";
import { mkdir, lstat, realpath } from "node:fs/promises";
import { homedir } from "node:os";
import { join, dirname } from "node:path";
import { z } from "zod";
import { branches } from "./branches.mts";
import { readGit } from "./git.mts";
import { repository } from "./repository.mts";
import {
  authorized,
  change,
  resolveProject,
  suspend,
  managedBy,
} from "./projects.mts";
import { Problem } from "./native.mts";
import { hash } from "./runtime.mts";

const cwd = z.string(),
  expected = z.string().length(64).optional();
export const treeRequest = z.discriminatedUnion("op", [
  z.strictObject({
    cwd,
    op: z.literal("create"),
    source: z.string().max(512),
    branch: z.string().min(1).max(180),
    expected,
  }),
  z.strictObject({ cwd, op: z.literal("remove"), path: z.string(), expected }),
]);
const parentFor = (main: string) =>
  join(
    homedir(),
    ".local",
    "share",
    "codex-webui",
    "worktrees",
    hash(main).slice(0, 16),
  );
type Check = (path: string) => IssueCode | undefined;
async function dirty(cwd: string) {
  const { bytes, truncated } = await readGit(cwd, [
    "status",
    "--porcelain=v1",
    "-z",
    "--ignored=matching",
    "--untracked-files=all",
  ]);
  return !!bytes.length || truncated;
}
export async function worktrees(cwd: string, check: Check) {
  const { main } = await repository(cwd);
  const { bytes, truncated } = await readGit(main, [
    "worktree",
    "list",
    "--porcelain",
    "-z",
  ]);
  if (truncated) throw new Problem("git.worktreeLimit");
  const entries = bytes.toString().split("\0\0").filter(Boolean);
  const trees = [];
  for (const [i, entry] of entries.entries()) {
    const fields = entry.split("\0");
    const path = i ? fields[0].slice(9) : main;
    if (!path || path.includes("\ufffd")) continue;
    const branch = fields
      .find((s) => s.startsWith("branch refs/heads/"))
      ?.slice(18);
    const head = fields.find((s) => s.startsWith("HEAD "))?.slice(5);
    const locked = fields.some(
      (s) => s === "locked" || s.startsWith("locked "),
    );
    const managed =
      dirname(path) === parentFor(main) && managedBy(path) === main;
    const registered = await authorized(path).then(
      () => true,
      () => false,
    );
    let changed: boolean | undefined;
    if (registered) {
      try {
        if ((await repository(path)).main === main) changed = await dirty(path);
      } catch {}
    }
    const code = check(path);
    const issue = code ? createIssue(code) : undefined;
    trees.push({
      path,
      branch,
      head,
      locked,
      managed,
      registered,
      dirty: changed,
      issue,
      reason: issue && legacyMessage(issue),
    });
  }
  const state = await branches(main);
  return { main, trees, refs: state.refs, branch: state.branch };
}

export async function treeAction(a: z.infer<typeof treeRequest>, check: Check) {
  const { main } = await repository(a.cwd);
  const parent = parentFor(main);
  if (
    main === parent ||
    parent.startsWith(main + "/") ||
    main.startsWith(parent + "/")
  )
    throw new Problem("git.worktreeDirectory");
  if (a.op === "create") {
    const state = await branches(main);
    const base = state.refs.find((r) => r.ref === a.source);
    if (!base) throw new Problem("git.baseChanged");
    if (
      a.branch.startsWith("-") ||
      a.branch === "HEAD" ||
      state.refs.some((r) => !r.remote && r.name === a.branch)
    )
      throw new Problem("git.branchExists");
    await readGit(main, ["check-ref-format", "refs/heads/" + a.branch]).catch(
      () => {
        throw new Problem("git.invalidBranch");
      },
    );
    const path = join(
      parent,
      a.branch.replaceAll("/", "-").slice(0, 48) +
        "-" +
        hash(a.branch).slice(0, 10),
    );
    const expected = hash(
      JSON.stringify([main, path, base.ref, base.id, a.branch]),
    );
    if (!a.expected) return { path, main, head: base.id, expected };
    if (expected !== a.expected) throw new Problem("git.baselineChanged");
    await mkdir(parent, { recursive: true, mode: 0o700 });
    const st = await lstat(parent);
    if (
      !st.isDirectory() ||
      st.uid !== process.getuid!() ||
      st.mode & 0o077 ||
      (await realpath(parent)) !== parent
    )
      throw new Problem("git.worktreeParent");
    if (
      await lstat(path).then(
        () => true,
        (e) => e.code !== "ENOENT",
      )
    )
      throw new Problem("git.worktreeExists");
    await readGit(
      main,
      ["worktree", "add", "--no-track", "-b", a.branch, path, base.id],
      { write: "refs", worktreeParent: parent },
    );
    const rows = await change(path, "add", await resolveProject(path), main);
    if ((await repository(path)).main !== main)
      throw new Problem("git.worktreeVerification");
    return { path, main, rows };
  }
  const { path } = a;
  if (
    managedBy(path) !== main ||
    dirname(path) !== parent ||
    (await realpath(parent)) !== parent ||
    path === main ||
    (await repository(path)).main !== main
  )
    throw new Problem("git.worktreeUnregistered");
  const tree = (await worktrees(main, check)).trees.find(
    (t) => t.path === path,
  );
  if (!tree || tree.locked || tree.dirty !== false)
    throw new Problem("git.worktreeDirty");
  const reason = check(path);
  if (reason) throw new Problem(reason);
  const st = await lstat(path);
  const expected = hash(
    JSON.stringify([main, path, tree.branch, tree.head, st.dev, st.ino]),
  );
  if (!a.expected) return { path, main, head: tree.head, expected };
  if (expected !== a.expected) throw new Problem("git.worktreeChanged");
  const release = suspend(path);
  try {
    const reason = check(path);
    if (reason) throw new Problem(reason);
    await readGit(main, ["worktree", "remove", path], {
      write: "refs",
      worktreeParent: parent,
    });
    return { main, path: main, rows: await change(path, "remove") };
  } finally {
    release();
  }
}
