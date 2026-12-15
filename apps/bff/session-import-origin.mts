import { constants } from "node:fs";
import { open } from "node:fs/promises";
import { join, resolve, sep } from "node:path";
import { z } from "zod";
import { home, profile } from "./runtime.mts";

const ledger = z.object({
  records: z.array(
    z.object({
      source_path: z.string(),
      imported_thread_id: z.string().uuid(),
      content_sha256: z.string().regex(/^[a-f0-9]{64}$/),
    }),
  ),
});
const history = z.object({
  data: z.array(
    z.object({ importId: z.string().uuid(), successes: z.array(z.unknown()) }),
  ),
});
const session = z.object({
  itemType: z.literal("SESSIONS"),
  cwd: z.string(),
  source: z.string(),
  target: z.string().uuid(),
});
const maxLedger = 8 * 1024 * 1024;
const roots = [".claude", ".cursor"].map(
  (dir) => join(profile.homeDirectory, dir, "projects") + sep,
);

// Unmarked native roots are not admitted by metadata alone. Both native
// records are required; ordinary threads/forks keep the existing origin gate.
export function importedSessionOrigin(readHistories: () => Promise<unknown>) {
  const certified = new Map<string, string>();
  let reading: Promise<z.infer<typeof history>["data"]> | undefined;
  return async (id: string, cwd: string): Promise<boolean> => {
    if (certified.get(id) === cwd) return true;
    try {
      const fd = await open(
        join(home, "external_agent_session_imports.json"),
        constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK,
      );
      let source: string | undefined;
      try {
        const st = await fd.stat({ bigint: true });
        if (
          !st.isFile() ||
          st.uid !== BigInt(profile.uid!) ||
          st.nlink !== 1n ||
          st.mode & 0o022n ||
          st.size > BigInt(maxLedger)
        )
          return false;
        const buffer = Buffer.alloc(Number(st.size));
        const { bytesRead } = await fd.read(buffer, 0, buffer.length, 0);
        if (
          bytesRead !== buffer.length ||
          (await fd.stat({ bigint: true })).ctimeNs !== st.ctimeNs
        )
          return false;
        const data = ledger.parse(JSON.parse(buffer.toString("utf8")));
        const entries = data.records.filter(
          (row) => row.imported_thread_id === id,
        );
        if (entries.length === 1) source = entries[0].source_path;
      } finally {
        await fd.close();
      }
      if (
        !source ||
        resolve(source) !== source ||
        !source.endsWith(".jsonl") ||
        !roots.some((root) => source!.startsWith(root))
      )
        return false;
      reading ??= readHistories()
        .then((response) => history.parse(response).data)
        .finally(() => {
          reading = undefined;
        });
      const records = await reading;
      const verified = records.some((row) =>
        row.successes.some((value) => {
          const item = session.safeParse(value).data;
          return (
            item?.cwd === cwd && item.target === id && item.source === source
          );
        }),
      );
      if (verified) {
        if (certified.size >= 2048) certified.clear();
        certified.set(id, cwd);
      }
      return verified;
    } catch {
      return false;
    }
  };
}
