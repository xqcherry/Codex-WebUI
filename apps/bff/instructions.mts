import { z } from "zod";
import { configFile, exclusiveConfig } from "./config-file.mts";
import { Problem } from "./native.mts";
import { hash } from "./runtime.mts";

const scope = {
  cwd: z.string().min(1).optional(),
  filename: z.enum(["AGENTS.md", "AGENTS.override.md"]),
};
const token = z.string().length(64);
const edit = { ...scope, version: token, expected: token.optional() };
export const instructionRequest = z.discriminatedUnion("op", [
  z.strictObject({ ...scope, op: z.literal("read") }),
  z.strictObject({
    ...edit,
    op: z.literal("save"),
    text: z
      .string()
      .refine(
        (s) =>
          Buffer.byteLength(s) <= 1048576 &&
          !s.includes("\0") &&
          Buffer.from(s).toString() === s,
      ),
  }),
  z.strictObject({ ...edit, op: z.literal("restore") }),
]);
export async function instructions(a: z.infer<typeof instructionRequest>) {
  const f = await configFile(a.cwd, a.filename);
  if (a.op === "read") {
    const override =
      a.filename === "AGENTS.md" &&
      (await configFile(a.cwd, "AGENTS.override.md")).original;
    return {
      path: f.path,
      version: f.version,
      exists: f.original !== null,
      text: f.original ?? "",
      restore: f.previous !== undefined,
      overridden: !!override && !!override.trim(),
    };
  }
  if (a.version !== f.version) throw new Problem("config.instructionsChanged");
  const next = a.op === "restore" ? f.previous : a.text;
  if (next === undefined) throw new Problem("config.instructionsBackup");
  if (next === f.original) throw new Problem("config.instructionsUnchanged");
  const expected = hash(JSON.stringify([f.version, a.op, next]));
  if (!a.expected) return { expected, text: next ?? "", remove: next === null };
  if (expected !== a.expected) throw new Problem("config.instructionsPreview");
  return exclusiveConfig(async () => {
    await f.commit(next, async () => {
      const result = await configFile(a.cwd, a.filename);
      if (result.original !== next) throw new Error();
    });
    return { done: true };
  });
}
