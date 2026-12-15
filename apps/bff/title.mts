import { isDeepStrictEqual } from "node:util";
import { z } from "zod";
import {
  defaultTitle,
  titleField,
} from "../../packages/protocol/src/title-items.mts";
import { configFile, exclusiveConfig } from "./config-file.mts";
import { readGit } from "./git.mts";
import { Problem, type connectNative } from "./native.mts";
import { authorized } from "./projects.mts";
import { hash } from "./runtime.mts";

const scope = z.string().min(1).max(4096).optional();
const list = z.array(z.string().min(1).max(128)).max(128);
export const titleRequest = z.discriminatedUnion("op", [
  z.strictObject({ op: z.literal("read"), cwd: scope }),
  z.strictObject({
    op: z.literal("save"),
    cwd: scope,
    version: z.string().regex(/^[a-f0-9]{64}$/),
    fields: list,
  }),
]);
type Native = Awaited<ReturnType<typeof connectNative>>;
const path = "tui.terminal_title";
const stale = () => new Problem("标题配置已变化，请刷新后重新保存");

export async function titleSettings(
  native: Native,
  request: z.infer<typeof titleRequest>,
  checkSession: () => void,
) {
  if (native.state().version !== "0.177.4")
    throw new Problem("当前 CLI 未验证标题配置");
  async function snapshot() {
    const generation = native.state().generation;
    const cwd = request.cwd ? await authorized(request.cwd) : undefined;
    const file = await configFile();
    const { config, origins, layers } = await native.call("config/read", {
      includeLayers: true,
      ...(cwd ? { cwd } : {}),
    });
    const parsed = list.nullish().safeParse(config?.tui?.terminal_title);
    const isUser = (name: any) =>
      name?.type === "user" && name.file === file.path && name.profile == null;
    const layer = Array.isArray(layers) && layers.find((l) => isUser(l?.name));
    if (
      !parsed.success ||
      !config ||
      !origins ||
      typeof layer?.version !== "string"
    )
      throw new Problem("CLI 未公开兼容的标题配置");
    if (generation !== native.state().generation) throw stale();
    const origin = origins[path] ?? origins.tui;
    const locked = !!origin && !isUser(origin.name);
    const raw = parsed.data ?? null;
    const fields = [
      ...new Set(raw?.map((key) => titleField(key) ?? key) ?? defaultTitle),
    ];
    return {
      file,
      generation,
      nativeVersion: layer.version,
      raw,
      result: {
        fields,
        locked,
        version: hash(
          JSON.stringify([
            generation,
            cwd,
            file.version,
            layer.version,
            raw,
            locked,
          ]),
        ),
      },
    };
  }

  if (request.op === "read") {
    const state = await snapshot();
    checkSession();
    return state.result;
  }
  return exclusiveConfig(async () => {
    const before = await snapshot();
    const { fields, version, locked } = before.result;
    if (locked) throw new Problem("标题配置受项目或管理员设置覆盖");
    if (version !== request.version) throw stale();
    if (
      new Set(request.fields).size !== request.fields.length ||
      request.fields.some(
        (key) => titleField(key) !== key && !fields.includes(key),
      )
    )
      throw new Problem("标题字段无效");
    checkSession();
    if (isDeepStrictEqual(fields, request.fields)) return before.result;
    const written = await native.call("config/batchWrite", {
      edits: [
        { keyPath: path, value: request.fields, mergeStrategy: "replace" },
      ],
      filePath: before.file.path,
      expectedVersion: before.nativeVersion,
      reloadUserConfig: false,
    });
    const after = await snapshot();
    if (
      written?.status !== "ok" ||
      written.filePath !== before.file.path ||
      written.version !== after.nativeVersion ||
      after.generation !== before.generation ||
      !isDeepStrictEqual(after.raw, request.fields)
    )
      throw new Problem("请刷新后核对 CLI 标题配置");
    return after.result;
  });
}

export async function titleBranch(cwd: string) {
  const path = await authorized(cwd);
  try {
    const { bytes, truncated } = await readGit(path, [
      "symbolic-ref",
      "--quiet",
      "--short",
      "HEAD",
    ]);
    const branch = bytes.toString("utf8").trim();
    return { branch: !truncated && branch.length <= 512 ? branch : "" };
  } catch {
    // Missing repository or detached HEAD has no branch name.
    return { branch: "" };
  }
}
