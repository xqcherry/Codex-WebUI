import { constants as f } from "node:fs";
import { lstat, open, readFile, readdir } from "node:fs/promises";
import { isAbsolute, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { z } from "zod";
import { configPairs, git, readGit, type Transport } from "./git.mts";
import { resolveProject } from "./projects.mts";
import { Problem } from "./native.mts";
import { hash } from "./runtime.mts";

function endpoint(cwd: string, raw: string) {
  if (!raw || /[\x00-\x1f\x7f]/.test(raw)) return;
  if (/^https:\/\/[\w.-]+(:\d+)?\/[\w./~%+-]+$/.test(raw))
    return { url: raw, protocol: "https" as const };
  if (
    /^(?:ssh:\/\/(?:[\w.-]+@)?[\w.-]+(?::\d+)?\/|[\w.-]+@[\w.-]+:)[\w./~-]+$/.test(
      raw,
    )
  )
    return { url: raw, protocol: "ssh" as const };
  if (raw.startsWith("file:///")) raw = fileURLToPath(raw);
  if (isAbsolute(raw) || raw.startsWith("./") || raw.startsWith("../"))
    return { url: resolve(cwd, raw), protocol: "file" as const };
}

const target = z.string().min(1).max(256);
export const syncRequest = z.strictObject({
  cwd: z.string(),
  remote: target,
  branch: target,
  expected: z.string().length(64),
  op: z.enum(["fetch", "pull", "push"]),
});
export async function remoteList(cwd: string) {
  const pairs = await configPairs(cwd);
  const { repo } = await git({ cwd });
  if (!repo?.branch || !repo.head) throw new Problem("git.noCommits");
  const values = (key: string) =>
    pairs.filter(([k]) => k === key).map(([, v]) => v);
  const current = values("branch." + repo.branch + ".remote").at(-1);
  const merge = values("branch." + repo.branch + ".merge").at(-1);
  const names = new Set(
    pairs
      .map(
        ([k]) => k.match(/^remote\.([a-zA-Z0-9_][a-zA-Z0-9_.-]*)\.url$/)?.[1],
      )
      .filter(Boolean),
  );
  const remotes = [];
  for (const name of names) {
    const urls = values("remote." + name + ".url"),
      destinations = values("remote." + name + ".pushurl");
    const source = urls.length === 1 ? endpoint(cwd, urls[0]) : undefined;
    const push =
      destinations.length === 1
        ? endpoint(cwd, destinations[0])
        : destinations.length
          ? undefined
          : source;
    const branch =
      name === current && merge?.startsWith("refs/heads/")
        ? merge.slice(11)
        : repo.branch;
    if (!source && !push) continue;
    const details = { name: name!, source, push, branch };
    remotes.push({
      ...details,
      expected: hash(JSON.stringify([cwd, repo.head, repo.branch, details])),
    });
  }
  return { head: repo.head, local: repo.branch, current, remotes };
}
const running = new Set<string>();
export async function syncRemote(a: z.infer<typeof syncRequest>) {
  const { cwd, branch, op, remote } = a;
  if (running.has(cwd)) throw new Problem("git.syncBusy");
  running.add(cwd);
  try {
    const state = await remoteList(cwd);
    const item = state.remotes.find(
      (r) => r.name === remote && r.expected === a.expected,
    );
    if (!item) throw new Problem("git.remoteChanged");
    const push = op === "push",
      target = push ? item.push : item.source;
    if (!target) throw new Problem("git.remoteUnavailable");
    if (branch.startsWith("-") || branch === "HEAD")
      throw new Problem("git.branchName");
    const ref = "refs/heads/" + branch,
      tracking = "refs/remotes/" + remote + "/" + branch;
    await readGit(cwd, ["check-ref-format", ref]).catch(() => {
      throw new Problem("git.branchName");
    });
    const transport: Transport = { protocol: target.protocol, push };
    let url = target.url,
      handle;
    try {
      if (target.protocol === "file") {
        const resolved = await resolveProject(url);
        if (resolved.cwd !== url || url === cwd)
          throw new Problem("git.barePath");
        handle = await open(url, f.O_NOFOLLOW | f.O_DIRECTORY);
        const dir = "/proc/self/fd/" + handle.fd;
        const st = await handle.stat();
        if (
          st.dev !== resolved.dev ||
          st.ino !== resolved.ino ||
          st.uid !== process.getuid!()
        )
          throw new Problem("git.remoteOwner");
        for (const name of ["objects", "refs", "HEAD", "config"]) {
          const file = await lstat(dir + "/" + name).catch(() => null);
          if (
            !(name === "HEAD" || name === "config"
              ? file?.isFile()
              : file?.isDirectory())
          )
            throw new Problem("git.bareRequired");
        }
        // Never substitute a default policy for a configured local server.
        // Managed repositories must use their actual SSH/HTTPS endpoint.
        if ((await lstat(dir + "/config")).size > 65536)
          throw new Problem("git.remoteService");
        const config = await readFile(dir + "/config", "utf8");
        if (
          !/^\s*bare\s*=\s*true\s*$/im.test(config) ||
          /\[\s*(receive|uploadpack|include|extensions)|hooksPath/i.test(config)
        )
          throw new Problem("git.remotePolicy");
        if (push) {
          const hooks = await readdir(dir + "/hooks").catch((e) => {
            if (e.code === "ENOENT") return [];
            throw e;
          });
          if (hooks.some((name) => !name.endsWith(".sample")))
            throw new Problem("git.remoteHooks");
        }
        transport.remoteFd = handle.fd;
        url = "/remote";
      }
      if (push) {
        await readGit(
          cwd,
          [
            "push",
            "--no-recurse-submodules",
            "--porcelain",
            ...(transport.protocol === "file"
              ? [
                  "--receive-pack=/usr/bin/git -c core.hooksPath=/dev/null receive-pack",
                ]
              : []),
            url,
            state.head + ":" + ref,
          ],
          { transport },
        );
        if (target.url === item.source?.url) {
          await readGit(cwd, [
            "update-ref",
            "--no-deref",
            tracking,
            state.head,
          ]).catch(() => {
            throw new Problem("git.trackingFailed");
          });
        }
        return { head: state.head };
      }
      await readGit(
        cwd,
        [
          "fetch",
          "--no-recurse-submodules",
          "--no-tags",
          "--no-write-fetch-head",
          url,
          "+" + ref + ":" + tracking,
        ],
        { write: "refs", transport },
      );
      const oid = (
        await readGit(cwd, ["rev-parse", "--verify", tracking + "^{commit}"])
      ).bytes
        .toString()
        .trim();
      if (op === "fetch") return { head: oid };
      const latest = await remoteList(cwd);
      if (!latest.remotes.some((r) => r.expected === a.expected))
        throw new Problem("git.fetchedBranchChanged");
      await readGit(
        cwd,
        [
          "merge",
          "--ff-only",
          "--no-edit",
          "--no-overwrite-ignore",
          "--no-stat",
          oid,
        ],
        { write: "tree" },
      );
      return { head: (await git({ cwd })).repo?.head };
    } finally {
      await handle?.close();
    }
  } finally {
    running.delete(cwd);
  }
}
