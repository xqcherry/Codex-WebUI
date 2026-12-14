import { z } from "zod";
import { Problem, type connectNative } from "./native.mts";
const model = z.object({
  model: z.string(),
  displayName: z.string(),
  isDefault: z.boolean(),
  hidden: z.boolean(),
  inputModalities: z.array(z.string()),
  supportedReasoningEfforts: z.array(z.object({ reasoningEffort: z.string() })),
});
type Native = Awaited<ReturnType<typeof connectNative>>;
async function readModels(native: Native) {
  const results = [];
  let cursor: string | null = null;
  do {
    const page = await native.call("model/list", { cursor });
    for (const raw of page.data) {
      const m = model.parse(raw);
      if (!m.hidden)
        results.push({
          model: m.model,
          label: m.displayName,
          default: m.isDefault,
          images: m.inputModalities.includes("image"),
          efforts: m.supportedReasoningEfforts.map((v) => v.reasoningEffort),
        });
    }
    if (!page.nextCursor || cursor === page.nextCursor) break;
    cursor = page.nextCursor;
  } while (cursor);
  return results;
}
let cached:
  | { generation: number; until: number; models: ReturnType<typeof readModels> }
  | undefined;
export function catalog(native: Native) {
  const { generation, online } = native.state();
  if (!online) throw new Problem("模型目录暂不可用");
  if (
    !cached ||
    cached.generation !== generation ||
    cached.until < Date.now()
  ) {
    const models = readModels(native);
    cached = { generation, until: Date.now() + 60000, models };
    models.catch(() => {
      if (cached?.models === models) cached = undefined;
    });
  }
  return cached.models;
}
export async function checkModel(
  native: Native,
  name: string | undefined,
  effort: string | undefined,
  image: boolean,
) {
  if (!name && !image) return;
  const options = await catalog(native);
  const match = options.find((m) => (name ? m.model === name : m.default));
  if (name && !match) throw new Problem("当前 CLI 未提供所选模型，请重新选择");
  if (name && match && effort && !match.efforts.includes(effort))
    throw new Problem("所选模型不支持该推理强度");
  if (image && match && !match.images)
    throw new Problem("所选模型不支持图片，附件已保留");
}
