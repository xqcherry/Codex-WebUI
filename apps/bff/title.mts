import { hostname } from "node:os";
import { isDeepStrictEqual } from "node:util";
import { z } from "zod";
import {
  defaultTitle,
  titleField,
} from "../../packages/protocol/src/title-items.mts";
import {
  defaultStatusColors,
  defaultStatusLine,
  statusField,
} from "../../packages/protocol/src/status-line-items.mts";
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
export const statusLineRequest = z.discriminatedUnion("op", [
  z.strictObject({ op: z.literal("read"), cwd: scope }),
  z.strictObject({
    op: z.literal("save"),
    cwd: scope,
    version: z.string().regex(/^[a-f0-9]{64}$/),
    fields: list,
    colors: z.boolean(),
  }),
]);
type Native = Awaited<ReturnType<typeof connectNative>>;
type Request = z.infer<typeof titleRequest> | z.infer<typeof statusLineRequest>;
type Surface = "title" | "status";
const colorsField = "status_line_use_colors";
const colorsPath = "tui." + colorsField;

export const titleSettings = (
  native: Native,
  request: z.infer<typeof titleRequest>,
  checkSession: () => void,
) => surfaceSettings("title", native, request, checkSession);

export const statusLineSettings = (
  native: Native,
  request: z.infer<typeof statusLineRequest>,
  checkSession: () => void,
) => surfaceSettings("status", native, request, checkSession);

async function surfaceSettings(
  surface: Surface,
  native: Native,
  request: Request,
  checkSession: () => void,
) {
  const status = surface === "status";
  const key = status ? "status_line" : "terminal_title";
  const path = "tui." + key;
  const canonical = status ? statusField : titleField;
  const fallback = status ? defaultStatusLine : defaultTitle;
  const stale = () =>
    new Problem(
      status
        ? "状态栏配置已变化，请刷新后重新保存"
        : "标题配置已变化，请刷新后重新保存",
    );
  if (!(status ? native.state().statusLine : native.state().windowTitle))
    throw new Problem(
      status ? "当前 CLI 未验证状态栏配置" : "当前 CLI 未验证标题配置",
    );
  async function snapshot() {
    const generation = native.state().generation;
    const cwd = request.cwd ? await authorized(request.cwd) : undefined;
    const file = await configFile();
    const { config, origins, layers } = await native.call("config/read", {
      includeLayers: true,
      ...(cwd ? { cwd } : {}),
    });
    const parsed = list.nullish().safeParse(config?.tui?.[key]);
    const colorsValue = z
      .boolean()
      .nullish()
      .safeParse(config?.tui?.[colorsField]);
    const colors = status
      ? (colorsValue.data ?? defaultStatusColors)
      : undefined;
    const isUser = (name: any) =>
      name?.type === "user" && name.file === file.path && name.profile == null;
    const layer = Array.isArray(layers) && layers.find((l) => isUser(l?.name));
    if (
      !parsed.success ||
      (status && !colorsValue.success) ||
      !config ||
      !origins ||
      typeof layer?.version !== "string"
    )
      throw new Problem(
        status ? "CLI 未公开兼容的状态栏配置" : "CLI 未公开兼容的标题配置",
      );
    if (generation !== native.state().generation) throw stale();
    const managed = (keyPath: string) => {
      const origin = origins[keyPath] ?? origins.tui;
      return !!origin && !isUser(origin.name);
    };
    const locked = managed(path);
    const colorsLocked = status && managed(colorsPath);
    const raw = parsed.data ?? null;
    const fields = [
      ...new Set(raw?.map((key) => canonical(key) ?? key) ?? fallback),
    ];
    return {
      file,
      generation,
      nativeVersion: layer.version,
      raw,
      result: {
        fields,
        locked,
        ...(status ? { configured: raw !== null, colors, colorsLocked, hostname: hostname() } : {}),
        version: hash(
          JSON.stringify([
            generation,
            cwd,
            file.version,
            layer.version,
            surface,
            raw,
            locked,
            colors,
            colorsLocked,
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
    const { fields, version, locked, colors, colorsLocked } = before.result;
    if (version !== request.version) throw stale();
    const nextColors = "colors" in request ? request.colors : undefined;
    const changeFields = !isDeepStrictEqual(fields, request.fields);
    const changeColors =
      status && nextColors !== undefined && colors !== nextColors;
    if ((locked && changeFields) || (colorsLocked && changeColors))
      throw new Problem(
        status
          ? "状态栏配置受项目或管理员设置覆盖"
          : "标题配置受项目或管理员设置覆盖",
      );
    if (
      new Set(request.fields).size !== request.fields.length ||
      request.fields.some(
        (key) => canonical(key) !== key && !fields.includes(key),
      )
    )
      throw new Problem(status ? "状态栏字段或参数无效" : "标题字段无效");
    checkSession();
    if (!changeFields && !changeColors) return before.result;
    const written = await native.call("config/batchWrite", {
      edits: [
        ...(changeFields
          ? [{ keyPath: path, value: request.fields, mergeStrategy: "replace" }]
          : []),
        ...(changeColors
          ? [
              {
                keyPath: colorsPath,
                value: nextColors,
                mergeStrategy: "replace",
              },
            ]
          : []),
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
      (changeFields && !isDeepStrictEqual(after.raw, request.fields)) ||
      (status && after.result.colors !== nextColors)
    )
      throw new Problem(
        status ? "请刷新后核对 CLI 状态栏配置" : "请刷新后核对 CLI 标题配置",
      );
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
