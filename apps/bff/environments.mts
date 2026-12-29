import { z } from "zod";
import { lstat } from "node:fs/promises";
import { join } from "node:path";
import { authorized, resolveProject } from "./projects.mts";
import { repository } from "./repository.mts";
import { hash } from "./runtime.mts";
import { store } from "./settings.mts";
import { Problem } from "./native.mts";
const preset = z.strictObject({
  id: z.string().uuid(),
  name: z.string().trim().min(1).max(80),
  command: z
    .string()
    .min(1)
    .max(4000)
    .regex(/^[^\p{Cc}\p{Cf}\p{Zl}\p{Zp}]+$/u)
    .refine((s) => !!s.trim()),
});
const config = z.strictObject({
  root: z.string(),
  presets: z.array(preset).max(40),
});
const data = await store("environments", z.array(config), []);
const cwd = z.string().min(1),
  version = z.string().length(64);
const request = z.discriminatedUnion("op", [
  z.strictObject({ op: z.literal("read"), cwd }),
  z.strictObject({ op: z.literal("save"), cwd, version, preset }),
  z.strictObject({
    op: z.literal("remove"),
    cwd,
    version,
    id: z.string().uuid(),
  }),
]);
export async function environment(body: unknown) {
  const a = request.parse(body);
  await authorized(a.cwd);
  const dot = await lstat(join(a.cwd, ".git")).catch((e) => {
    if (e.code !== "ENOENT") throw e;
    return undefined;
  });
  const main = dot?.isFile() ? (await repository(a.cwd)).main : a.cwd;
  const root = hash(
    JSON.stringify(await resolveProject(await authorized(main))),
  );
  function view(all: z.infer<typeof config>[]) {
    const presets = all.find((v) => v.root === root)?.presets ?? [];
    return {
      main,
      presets,
      version: hash(JSON.stringify([root, presets])),
      locked: data.locked,
    };
  }
  if (a.op === "read") await data.revalidate();
  else {
    await data.update((all) => {
      const current = view(all);
      if (a.version !== current.version)
        throw new Problem("config.environmentChanged");
      const id = a.op === "save" ? a.preset.id : a.id;
      const presets = current.presets.filter((p) => p.id !== id);
      if (a.op === "save") {
        if (presets.some((p) => p.name === a.preset.name))
          throw new Problem("config.environmentDuplicate");
        if (presets.length >= 40) throw new Problem("config.environmentLimit");
        presets.unshift(a.preset);
      }
      const rest = all.filter((v) => v.root !== root);
      return presets.length ? [{ root, presets }, ...rest] : rest;
    });
  }
  return view(data.get());
}
