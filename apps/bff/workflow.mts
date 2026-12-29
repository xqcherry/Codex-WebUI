import { repository } from "./repository.mts";
import { z } from "zod";
import { readFile, lstat } from "node:fs/promises";
import { join } from "node:path";
import { commitRequest, configPairs, git, readGit } from "./git.mts";
import { branches } from "./branches.mts";
import { browse, editFile, editRequest, parts } from "./files.mts";
import { Problem } from "./native.mts";
import { hash } from "./runtime.mts";
import { authorized } from "./projects.mts";

const operation = z.enum([
  "stash",
  "apply",
  "pop",
  "drop",
  "cherry-pick",
  "merge",
  "rebase",
  "continue",
  "abort",
  "resolve",
  "restore",
  "undo",
]);
export const flowRequest = z.strictObject({
  cwd: z.string(),
  op: operation,
  expected: z.string().length(64).optional(),
  target: z.string().max(1024).optional(),
  includeNew: z.boolean().optional(),
  message: z
    .string()
    .trim()
    .max(256)
    .regex(/^[^\p{Cc}]*$/u)
    .optional(),
  resolution: z.enum(["ours", "theirs", "manual", "working"]).optional(),
  text: z
    .string()
    .max(1024 * 1024)
    .optional(),
  name: commitRequest.shape.name.optional(),
  email: commitRequest.shape.email.optional(),
});

type Action = z.infer<typeof flowRequest>;
const diffFlags = [
  "--no-ext-diff",
  "--no-textconv",
  "--no-color",
  "--no-renames",
];
async function output(cwd: string, args: string[]) {
  const { bytes, truncated } = await readGit(cwd, args);
  if (truncated) throw new Problem("git.diffLimit");
  return bytes.toString();
}
async function stateFiles(cwd: string) {
  await authorized(cwd);
  const base = (await repository(cwd)).admin;
  if (!(await lstat(base)).isDirectory()) throw new Problem("git.rootRequired");
  const exists = async (file: string) =>
    lstat(join(base, file)).then(
      (st) => {
        if (st.isSymbolicLink()) throw new Problem("git.operationLink");
        return true;
      },
      (e) => {
        if (e.code !== "ENOENT") throw e;
        return false;
      },
    );
  if (await exists("rebase-merge")) return "rebase";
  if (await exists("MERGE_HEAD")) return "merge";
  if (
    (await exists("rebase-apply")) ||
    (await exists("REVERT_HEAD")) ||
    (await exists("sequencer"))
  )
    return "other";
  if (await exists("CHERRY_PICK_HEAD")) return "cherry-pick";
  return "";
}
export async function workflow(cwd: string) {
  const state = await branches(cwd);
  const { changes, truncated } = await git({ cwd });
  if (truncated) throw new Problem("git.incompleteChanges");
  const current = await stateFiles(cwd);
  const stashes = (
    await output(cwd, ["stash", "list", "--format=%H%x00%gs", "-n", "100"])
  )
    .trimEnd()
    .split("\n")
    .flatMap((line, i) => {
      const [id, title] = line.split("\0");
      return /^[a-f0-9]{40}$/.test(id)
        ? [{ id, title, ref: "stash@{" + i + "}" }]
        : [];
    });
  const settings = await configPairs(cwd);
  const identity = (key: string) => settings.findLast(([k]) => k === key)?.[1];
  return {
    ...state,
    stashes,
    modified:
      changes?.filter((c) => c.group === "work").map((c) => c.path) ?? [],
    current,
    name: identity("user.name"),
    email: identity("user.email"),
    conflicts:
      changes?.filter((c) => c.group === "conflict").map((c) => c.path) ?? [],
  };
}

async function snapshot(a: Action) {
  const { cwd, op, target } = a;
  if (op === "restore" && target) parts(target);
  const state = await workflow(cwd);
  const { head, branch, current, conflicts, stashes, refs } = state;
  if (!head) throw new Problem("git.initialCommit");
  if (current === "other") throw new Problem("git.operationBusy");
  if (
    (current || conflicts.length) &&
    !["continue", "abort", "resolve"].includes(op)
  )
    throw new Problem("git.activeConflict");
  if (!branch && !current) throw new Problem("git.localBranchRequired");
  const status = await output(cwd, [
    "status",
    "--porcelain=v1",
    "--no-renames",
    "-z",
    "--untracked-files=all",
  ]);
  const tracked = status
    .split("\0")
    .filter((s) => s && !s.startsWith("?? "))
    .map((s) => s.slice(3));
  const index = await output(cwd, [
    "diff",
    "--cached",
    "--binary",
    ...diffFlags,
  ]);
  const work = await output(cwd, ["diff", "--binary", ...diffFlags]);
  let args: string[] = [],
    impact = "",
    patch = "",
    content: string | undefined,
    version: string | undefined;
  let paths: string[] = [];
  const versions: string[] = [];
  const changed = async (...revs: string[]) =>
    (
      await output(cwd, [
        "diff",
        "--name-only",
        "-z",
        ...diffFlags,
        ...revs,
        "--",
      ])
    )
      .split("\0")
      .filter(Boolean);
  const clean = () => {
    if (tracked.length) throw new Problem("git.trackedChanges");
  };
  const stash = stashes.find((s) => s.ref === target);
  switch (op) {
    case "stash":
      paths = tracked;
      if (a.includeNew) {
        for (const row of status
          .split("\0")
          .filter((s) => s.startsWith("?? "))) {
          const path = row.slice(3);
          const file = await browse({ cwd, path, mode: "preview" });
          if (!file.version) throw new Problem("git.stashBinary");
          versions.push(file.version);
          paths.push(path);
        }
      }
      if (!paths.length) throw new Problem("git.emptyStash");
      impact = a.includeNew
        ? "将已跟踪修改和未跟踪文件一并储藏"
        : "储藏已暂存与未暂存的修改，未跟踪文件保留";
      args = [
        "stash",
        "push",
        ...(a.includeNew ? ["--include-untracked"] : []),
        "-m",
        a.message || "Web UI · " + branch,
      ];
      break;
    case "apply":
    case "pop":
    case "drop":
      if (!stash) throw new Problem("git.stashChanged");
      if (op !== "drop") clean();
      paths = await changed(stash.id + "^1", stash.id);
      const parents = (
        await output(cwd, ["show", "-s", "--format=%P", stash.id])
      )
        .trim()
        .split(" ");
      if (parents[2])
        paths.push(
          ...(
            await output(cwd, [
              "ls-tree",
              "-r",
              "--name-only",
              "-z",
              parents[2],
            ])
          )
            .split("\0")
            .filter(Boolean),
        );
      patch = await output(cwd, [
        "diff",
        ...diffFlags,
        stash.id + "^1",
        stash.id,
        "--",
      ]);
      impact =
        stash.title +
        " · " +
        (op === "drop"
          ? "永久删除这条储藏"
          : "恢复到当前工作区" +
            (op === "pop" ? "，成功后删除储藏" : "，保留储藏"));
      args = ["stash", op, ...(op === "drop" ? [] : ["--index"]), stash.ref];
      break;
    case "cherry-pick": {
      clean();
      const ref = refs.find((r) => r.ref === target);
      if (!ref || ref.id === head) throw new Problem("git.otherBranch");
      const parents = (await output(cwd, ["show", "-s", "--format=%P", ref.id]))
        .trim()
        .split(" ");
      if (parents.length !== 1 || !parents[0])
        throw new Problem("git.mergeCherryPick");
      paths = await changed(parents[0], ref.id);
      patch = await output(cwd, [
        "diff",
        ...diffFlags,
        parents[0],
        ref.id,
        "--",
      ]);
      impact =
        "仅将 " +
        ref.name +
        " 的最新提交 " +
        ref.id +
        " 应用到 " +
        branch +
        "，保留来源分支";
      args = ["cherry-pick", "--no-edit", ref.id];
      break;
    }
    case "merge":
    case "rebase": {
      clean();
      const ref = refs.find((r) => r.ref === target);
      if (!ref || ref.id === head) throw new Problem("git.otherBranch");
      paths = await changed(head, ref.id);
      impact =
        op === "merge"
          ? "将 " + ref.name + " 合入 " + branch
          : "把 " + branch + " 的独有提交重放到 " + ref.name + "，重写本地历史";
      args =
        op === "merge"
          ? ["merge", "--no-edit", "--no-overwrite-ignore", "--no-stat", ref.id]
          : ["rebase", "--no-autostash", ref.id];
      break;
    }
    case "continue":
    case "abort":
      if (!current) throw new Problem("git.noMerge");
      if (op === "continue" && conflicts.length)
        throw new Problem("git.unresolved");
      if (op === "continue" && current === "rebase") {
        const todo = join(
          (await repository(cwd)).admin,
          "rebase-merge/git-rebase-todo",
        );
        const st = await lstat(todo);
        if (
          !st.isFile() ||
          st.size > 1024 * 1024 ||
          !(await readFile(todo, "utf8"))
            .split("\n")
            .every((line) => /^\s*(?:#.*|pick [a-f0-9]+ .*)?$/.test(line))
        )
          throw new Problem("git.rebaseReview");
      }
      paths = tracked;
      if (op === "abort" && current !== "cherry-pick")
        paths.push(...(await changed(head, "ORIG_HEAD")));
      impact =
        (op === "continue" ? "继续" : "中止") +
        (current === "merge"
          ? "合并"
          : current === "cherry-pick"
            ? "转移提交"
            : "变基") +
        (op === "abort" ? "，当前冲突处理将被丢弃" : "");
      args = [current, "--" + op];
      break;
    case "restore":
      if (
        !target ||
        !tracked.includes(target) ||
        !status.split("\0").some((r) => r.slice(3) === target && r[1] !== " ")
      )
        throw new Problem("git.unstagedRequired");
      paths = [target];
      impact = "用索引版本恢复该文件，丢弃未暂存的修改";
      patch = await output(cwd, ["diff", ...diffFlags, "--", target]);
      args = ["restore", "--worktree", "--", target];
      break;
    case "undo": {
      const [parent, ...others] = (
        await output(cwd, ["show", "--no-patch", "--format=%P", head])
      )
        .trim()
        .split(" ");
      if (!parent || others.length) throw new Problem("git.revertMerge");
      if ((await output(cwd, ["branch", "-r", "--contains", head])).trim())
        throw new Problem("git.publishedCommit");
      paths = await changed(parent, head);
      patch = await output(cwd, ["diff", ...diffFlags, parent, head, "--"]);
      impact =
        "将 " +
        branch +
        " 移回 " +
        parent.slice(0, 10) +
        "，保留索引和工作区";
      args = ["reset", "--soft", parent];
      break;
    }
    case "resolve": {
      if (!target || !conflicts.includes(target))
        throw new Problem("git.conflictChanged");
      paths = [target];
      impact = "将所选内容写入工作区，并标记该文件已解决";
      const file = await browse({ cwd, path: target, mode: "preview" }).catch(
        () => null,
      );
      version = file?.version;
      content = file?.version ? file.text : undefined;
      const stages = await output(cwd, [
        "ls-files",
        "--unmerged",
        "--",
        target,
      ]);
      const side =
        a.resolution === "ours" ? 2 : a.resolution === "theirs" ? 3 : 0;
      if (side) {
        const id = stages.match(
          new RegExp("^[0-9]+ ([0-9a-f]+) " + side + "\\t", "m"),
        )?.[1];
        if (id) {
          const blob = await output(cwd, ["cat-file", "blob", id]);
          content = blob.includes("\0") ? "二进制文件" : blob;
          args = ["checkout", "--" + a.resolution, "--", target];
        } else {
          impact = "所选版本删除了文件，将删除工作区文件并标记已解决";
          args = ["rm", "-f", "--", target];
        }
      } else if (!version) throw new Problem("git.sideRequired");
      break;
    }
  }
  paths = [...new Set(paths)];
  for (const path of paths)
    if (!parts(path).length || path.includes("\ufffd"))
      throw new Problem("git.unverifiedPath");
  const pending =
    current === "cherry-pick"
      ? await output(cwd, ["rev-parse", "CHERRY_PICK_HEAD"])
      : current === "merge"
        ? await output(cwd, ["rev-parse", "MERGE_HEAD"])
        : current === "rebase"
          ? await output(cwd, ["rev-parse", "ORIG_HEAD"])
          : "";
  const expected = hash(
    JSON.stringify([
      state.expected,
      pending,
      current,
      stashes,
      status,
      index,
      work,
      op,
      target,
      a.resolution,
      a.message,
      versions,
      paths,
      args,
      content,
      version,
    ]),
  );
  return {
    expected,
    head,
    branch,
    impact,
    paths,
    patch,
    content,
    version,
    args,
  };
}

export async function operate(a: Action) {
  const { cwd, op, target } = a;
  const {
    expected,
    head,
    branch,
    impact,
    paths,
    patch,
    content,
    version,
    args,
  } = await snapshot(a);
  if (!a.expected)
    return { expected, head, branch, impact, paths, patch, content };
  if (expected !== a.expected) throw new Problem("git.previewChanged");
  const identity =
    a.name && a.email
      ? ["-c", "user.name=" + a.name, "-c", "user.email=" + a.email]
      : [];
  if (op === "resolve" && target) {
    if (a.resolution === "manual" || a.resolution === "working") {
      const text = a.resolution === "manual" ? a.text : content;
      if (
        text === undefined ||
        /^(?:<<<<<<< |=======\r?$|>>>>>>> )/m.test(text)
      )
        throw new Problem("git.markers");
      if (a.resolution === "manual")
        await editFile(
          editRequest.parse({ cwd, path: target, op: "save", version, text }),
        );
    } else if (args.length) await readGit(cwd, args, { write: "tree" });
    else throw new Problem("git.resolutionRequired");
    if (args[0] !== "rm")
      await readGit(cwd, ["add", "--", target], { write: "refs" });
  } else {
    try {
      await readGit(cwd, [...identity, ...args], {
        write: "tree",
        stashPush: op === "stash",
      });
    } catch (e) {
      if (
        ["cherry-pick", "merge", "rebase", "continue", "apply", "pop"].includes(
          op,
        )
      ) {
        const next = await workflow(cwd);
        if (next.conflicts.length) return { conflicts: next.conflicts };
      }
      throw e;
    }
  }
  return { done: true };
}
