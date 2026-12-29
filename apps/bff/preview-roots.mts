import { dirname, isAbsolute } from "node:path";
import { z } from "zod";
import { previewPath } from "./file-path.mts";
import { Problem } from "./native.mts";
import { resolveProject } from "./projects.mts";
import { secret } from "./runtime.mts";
import { store } from "./settings.mts";

// Separate from projects: this list never feeds Codex, terminals, Git, file
// operations or search. Authorize the canonical directory, not its spelling.
const cwd = z.string().min(1).max(4096);
const identity = z.strictObject({ cwd, dev: z.number(), ino: z.number() });
type Root = z.infer<typeof identity>;
const roots = await store("preview-roots", z.array(identity).max(64), []);
const proposals = new WeakMap<
  object,
  { root: Root; key: string; expires: number }
>();
const request = z.discriminatedUnion("op", [
  z.strictObject({ op: z.literal("list") }),
  z.strictObject({ op: z.literal("resolve"), cwd }),
  z.strictObject({ op: z.literal("add"), cwd, key: z.string() }),
  z.strictObject({ op: z.literal("remove"), cwd }),
]);

// Pure syntax and scope checks can also run before offering a grant. Do not
// probe a model-supplied path on disk until the user requests confirmation.
export function checkPreviewFolder(path: string) {
  if (
    !isAbsolute(path) ||
    dirname(path) === "/" ||
    /^\/(?:dev|etc|proc|root|run|sys|boot)(?:\/|$)/.test(path) ||
    path.includes("\\")
  )
    throw new Problem("filesystem.directoryRequired");
  previewPath(path.slice(1), true);
}
async function resolveRoot(path: string) {
  checkPreviewFolder(path);
  const root = await resolveProject(path);
  if (root.cwd !== path) throw new Problem("filesystem.realPath");
  return root;
}
const same = (a: Root, b: Root) =>
  a.cwd === b.cwd && a.dev === b.dev && a.ino === b.ino;

export async function previewRoots(session: object, body: unknown) {
  const input = request.parse(body);
  if (input.op === "resolve") {
    const root = await resolveRoot(input.cwd);
    const key = secret();
    proposals.set(session, { root, key, expires: Date.now() + 120000 });
    return { cwd: root.cwd, key };
  }
  if (input.op === "add") {
    const proposal = proposals.get(session);
    if (
      !proposal ||
      input.key !== proposal.key ||
      proposal.expires <= Date.now() ||
      proposal.root.cwd !== input.cwd
    )
      throw new Problem("filesystem.approvalExpired");
    proposals.delete(session);
    const root = await resolveRoot(input.cwd);
    if (!same(root, proposal.root)) throw new Problem("filesystem.pathChanged");
    await roots.update((old) => {
      const others = old.filter((r) => r.cwd !== root.cwd);
      if (others.length >= 64) throw new Problem("filesystem.rootLimit");
      return [root, ...others];
    });
  } else if (input.op === "remove") {
    await roots.update((old) => old.filter((r) => r.cwd !== input.cwd));
  }
  return { roots: roots.get().map((r) => r.cwd), locked: roots.locked };
}

export function previewRoot(path: string) {
  return roots
    .get()
    .filter((r) => path.startsWith(r.cwd + "/"))
    .sort((a, b) => b.cwd.length - a.cwd.length)[0];
}

export async function authorizePreview(cwd: string) {
  const actual = await resolveRoot(cwd);
  if (!roots.get().some((r) => same(r, actual)))
    throw new Problem("filesystem.rootChanged");
}
