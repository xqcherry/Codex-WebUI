import { z } from "zod";
import { lstat } from "node:fs/promises";
import { join } from "node:path";
import { guideMarkdown } from "../../packages/protocol/src/init-guide.mts";
import type { Summary } from "../../packages/protocol/src/local-threads.mts";
import { authorized } from "./projects.mts";
import { configFile, exclusiveConfig } from "./config-file.mts";
import { Problem, type connectNative } from "./native.mts";
import { hash } from "./runtime.mts";

const cwd = z.string().min(1).max(4096);
const target = { cwd, threadId: z.string().uuid() };
export const initGuideRequest = z.discriminatedUnion("op", [
  z.strictObject({ op: z.literal("read"), cwd }),
  z.strictObject({ op: z.literal("preview"), ...target }),
  z.strictObject({
    op: z.literal("create"),
    ...target,
    expected: z.string().length(64),
  }),
]);

async function present(path: string) {
  try {
    await lstat(path);
    return true;
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === "ENOENT") return false;
    throw e;
  }
}

export async function newGuideTarget(cwd: string) {
  const path = join(await authorized(cwd), "AGENTS.md");
  if (await present(path))
    throw new Problem("项目已有 AGENTS.md，未修改原文件");
  const file = await configFile(cwd, "AGENTS.md");
  if (file.original !== null)
    throw new Problem("项目已有 AGENTS.md，未修改原文件");
  return file;
}

export async function initGuide(
  native: Awaited<ReturnType<typeof connectNative>>,
  visible: (id: string) => Promise<Summary>,
  request: z.infer<typeof initGuideRequest>,
) {
  const cwd = await authorized(request.cwd);
  if (request.op === "read") {
    const path = join(cwd, "AGENTS.md");
    return {
      path,
      exists: await present(path),
      overridden: await present(join(cwd, "AGENTS.override.md")),
    };
  }

  async function prepare(threadId: string) {
    const source = await visible(threadId);
    if (source.cwd !== cwd || source.archived)
      throw new Problem("请选择当前项目未归档的生成对话");
    const file = await newGuideTarget(cwd);
    const { data } = await native.call("thread/turns/list", {
      threadId,
      sortDirection: "desc",
      itemsView: "full",
      limit: 1,
    });
    const turn = data?.[0];
    const markdown =
      turn?.status === "completed" && Array.isArray(turn.items)
        ? guideMarkdown(turn.items)
        : undefined;
    if (!markdown) throw new Problem("最近轮次没有已完成的 AGENTS.md 草稿");
    const expected = hash(
      JSON.stringify([cwd, threadId, turn.id, file.version, markdown]),
    );
    return { file, markdown, expected };
  }

  if (request.op === "preview") {
    const { file, markdown, expected } = await prepare(request.threadId);
    return { path: file.path, markdown, expected };
  }
  return exclusiveConfig(async () => {
    const { file, markdown, expected } = await prepare(request.threadId);
    if (request.expected !== expected)
      throw new Problem("生成稿或目标已变化，请重新预览");
    await file.createGuide(markdown);
    return { done: true, path: file.path };
  });
}
