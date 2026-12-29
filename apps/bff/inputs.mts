import { z } from "zod";
import type { UserInput } from "../../packages/protocol/generated/v2/UserInput";
import { Problem, type connectNative } from "./native.mts";
import { hash } from "./runtime.mts";
import { parts } from "./files.mts";
const mib = 1024 * 1024;
export const attachments = z
  .array(
    z.strictObject({
      name: z.string().min(1).max(255),
      data: z
        .string()
        .min(1)
        .max(Math.ceil((10 * mib) / 3) * 4),
      type: z.string().max(128),
    }),
  )
  .max(8);
export function decodeFiles(files: z.infer<typeof attachments>): UserInput[] {
  let total = 0;
  return files.map(({ name, type, data }) => {
    if (parts(name).length !== 1 || name.includes("\\"))
      throw new Problem("filesystem.attachmentName");
    const bytes = Buffer.from(data, "base64");
    total += bytes.length;
    if (
      bytes.length > 10 * mib ||
      total > 25 * mib ||
      bytes.toString("base64") !== data
    )
      throw new Problem("filesystem.attachmentSize");
    const format =
      bytes.length >= 57 &&
      bytes.readUInt32BE(8) === 13 &&
      bytes.readUInt32BE(16) > 0 &&
      bytes.readUInt32BE(20) > 0 &&
      bytes.toString("latin1", bytes.length - 8, bytes.length - 4) === "IEND" &&
      bytes.subarray(0, 8).equals(Buffer.from("89504e470d0a1a0a", "hex")) &&
      bytes.toString("latin1", 12, 16) === "IHDR"
        ? "image/png"
        : bytes.length >= 32 &&
            bytes.includes(Buffer.from([255, 218])) &&
            bytes[0] === 255 &&
            bytes[1] === 216 &&
            bytes[2] === 255 &&
            bytes.at(-2) === 255 &&
            bytes.at(-1) === 217
          ? "image/jpeg"
          : bytes.length >= 30 &&
              bytes.readUInt32LE(4) + 8 === bytes.length &&
              bytes.toString("latin1", 0, 4) === "RIFF" &&
              bytes.toString("latin1", 8, 12) === "WEBP" &&
              bytes.toString("latin1", 12, 15) === "VP8"
            ? "image/webp"
            : null;
    if (format && (!type || type === format))
      return { type: "image", url: "data:" + format + ";base64," + data };
    if (
      type.startsWith("image/") ||
      /\.(png|jpe?g|webp|gif|bmp|avif|svg)$/i.test(name) ||
      bytes.includes(0)
    )
      throw new Problem("filesystem.attachmentFormat");
    let body;
    try {
      body = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
    } catch {
      throw new Problem("filesystem.attachmentEncoding");
    }
    return {
      type: "text",
      text: "\n附件 " + JSON.stringify(name) + "：\n" + body + "\n",
      text_elements: [],
    };
  });
}
type Native = Awaited<ReturnType<typeof connectNative>>;
export async function skillCatalog(
  native: Native,
  cwd: string,
  forceReload = false,
) {
  const { data } = await native.call("skills/list", {
    cwds: [cwd],
    ...(forceReload ? { forceReload: true } : {}),
  });
  const row = data.find((entry: any) => entry.cwd === cwd);
  const items = z
    .array(
      z.object({
        enabled: z.boolean(),
        name: z.string(),
        path: z.string(),
        description: z.string(),
        scope: z.string(),
        pluginId: z.string().nullish(),
      }),
    )
    .parse(row?.skills ?? [])
    .map((s) => ({ ...s, id: hash(JSON.stringify([cwd, s.path, s.name])) }));
  return { items, errors: row?.errors?.length ?? 0 };
}
export async function skills(native: Native, cwd: string) {
  return (await skillCatalog(native, cwd)).items.filter((s) => s.enabled);
}
export async function skillInput(
  native: Native,
  cwd: string,
  id: string,
): Promise<UserInput> {
  const skill = (await skills(native, cwd)).find((s) => s.id === id);
  if (!skill) throw new Problem("integration.skillExpired");
  return { type: "skill", name: skill.name, path: skill.path };
}
