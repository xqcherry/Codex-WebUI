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
      throw new Problem("附件名称无效");
    const bytes = Buffer.from(data, "base64");
    total += bytes.length;
    if (
      bytes.length > 10 * mib ||
      total > 25 * mib ||
      bytes.toString("base64") !== data
    )
      throw new Problem("附件过大或格式无效");
    const format =
      bytes.subarray(0, 8).equals(Buffer.from("89504e470d0a1a0a", "hex")) &&
      bytes.toString("ascii", 12, 16) === "IHDR"
        ? "image/png"
        : bytes[0] === 255 &&
            bytes[1] === 216 &&
            bytes[2] === 255 &&
            bytes.at(-2) === 255 &&
            bytes.at(-1) === 217
          ? "image/jpeg"
          : bytes.toString("ascii", 0, 4) === "RIFF" &&
              bytes.toString("ascii", 8, 12) === "WEBP" &&
              bytes.toString("ascii", 12, 15) === "VP8"
            ? "image/webp"
            : null;
    if (format && (!type || type === format))
      return { type: "image", url: "data:" + format + ";base64," + data };
    if (type.startsWith("image/") || bytes.includes(0))
      throw new Problem(name + " 不是支持的图片或文本");
    let body;
    try {
      body = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
    } catch {
      throw new Problem(name + " 不是 UTF-8 文本");
    }
    return {
      type: "text",
      text: "\n附件 " + JSON.stringify(name) + "：\n" + body + "\n",
      text_elements: [],
    };
  });
}
type Native = Awaited<ReturnType<typeof connectNative>>;
export async function skills(native: Native, cwd: string) {
  const { data } = await native.call("skills/list", { cwds: [cwd] });
  const row = data.find((entry: any) => entry.cwd === cwd);
  return z
    .array(
      z.object({
        enabled: z.boolean(),
        name: z.string(),
        path: z.string(),
        description: z.string(),
        scope: z.string(),
      }),
    )
    .parse(row?.skills ?? [])
    .filter((s) => s.enabled)
    .map((s) => ({ ...s, id: hash(JSON.stringify([cwd, s.path, s.name])) }));
}
export async function skillInput(
  native: Native,
  cwd: string,
  id: string,
): Promise<UserInput> {
  const skill = (await skills(native, cwd)).find((s) => s.id === id);
  if (!skill) throw new Problem("Skill 已失效，请重新选择");
  return { type: "skill", name: skill.name, path: skill.path };
}
