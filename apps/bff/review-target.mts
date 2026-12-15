import { z } from "zod";
import { branches } from "./branches.mts";
import { readGit } from "./git.mts";
import { Problem } from "./native.mts";

const oid = z.string().regex(/^[0-9a-f]{40}$/);
export const reviewSelection = z.discriminatedUnion("type", [
  z.strictObject({
    type: z.literal("baseBranch"),
    ref: z
      .string()
      .max(512)
      .regex(/^refs\/(heads|remotes)\/[^\x00-\x20\x7f]+$/),
    tip: oid,
    head: oid,
  }),
  z.strictObject({ type: z.literal("commit"), sha: oid }),
]);

export async function reviewTarget(
  cwd: string,
  selected?: z.infer<typeof reviewSelection>,
  instructions?: string,
) {
  if (!selected)
    return instructions
      ? { type: "custom", instructions }
      : { type: "uncommittedChanges" };
  if (selected.type === "baseBranch") {
    const repo = await branches(cwd);
    const branch = repo.refs.find((r) => r.ref === selected.ref);
    if (!branch || branch.id !== selected.tip || repo.head !== selected.head)
      throw new Problem("审查分支或当前 HEAD 已变化，请刷新后重新选择");
    // Use the exact local/remote-tracking ref, never a revision expression.
    return { type: "baseBranch", branch: branch.ref };
  }
  // A full ID from the client still has to identify a commit in this repository.
  // ^{commit} peels tags, so compare the resolution with the exact submitted ID.
  const result = await readGit(cwd, [
    "rev-parse",
    "--verify",
    "--end-of-options",
    selected.sha + "^{commit}",
  ]).catch(() => null);
  if (
    !result ||
    result.truncated ||
    result.bytes.toString().trim() !== selected.sha
  )
    throw new Problem("当前仓库中没有此审查提交");
  return { type: "commit", sha: selected.sha, title: null };
}
