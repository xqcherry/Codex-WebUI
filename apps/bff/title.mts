import {
  managedSetting,
  surfaceFields as list,
} from "./config-capabilities.mts";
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
import {
  configFile,
  readSettings,
  writeSettings,
  exclusiveConfig,
} from "./config-file.mts";
import { readGit } from "./git.mts";
import { Problem, requireCapability, type connectNative } from "./native.mts";
import { authorized } from "./projects.mts";
import { hash } from "./runtime.mts";

const scope = z.string().min(1).max(4096).optional();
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
    new Problem(status ? "config.statusChanged" : "config.titleChanged");
  const capability = status ? "statusLine" : "windowTitle";
  requireCapability(native, capability);
  async function snapshot() {
    const generation = native.state().generation;
    const cwd = request.cwd ? await authorized(request.cwd) : undefined;
    const file = await configFile();
    const { config, origins, layer } = await readSettings(
      native,
      capability,
      file.path,
      cwd,
    );
    const colors = status
      ? (config.tui?.[colorsField] ?? defaultStatusColors)
      : undefined;
    if (generation !== native.state().generation) throw stale();
    const managed = (keyPath: string) =>
      !!layer.disabledReason || managedSetting(origins, keyPath, file.path);
    const locked = managed(path);
    const colorsLocked = status && managed(colorsPath);
    const raw: string[] | null = config.tui?.[key] ?? null;
    const fields = [
      ...new Set(raw?.map((key) => canonical(key) ?? key) ?? fallback),
    ];
    return {
      file,
      generation,
      layer,
      raw,
      result: {
        fields,
        locked,
        ...(status
          ? {
              configured: raw !== null,
              colors,
              colorsLocked,
              hostname: hostname(),
            }
          : {}),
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
        status ? "config.statusManaged" : "config.titleManaged",
      );
    if (
      new Set(request.fields).size !== request.fields.length ||
      request.fields.some(
        (key) => canonical(key) !== key && !fields.includes(key),
      )
    )
      throw new Problem(
        status ? "config.statusInvalid" : "config.titleInvalid",
      );
    checkSession();
    if (!changeFields && !changeColors) return before.result;
    const after = await writeSettings(
      native,
      capability,
      before,
      [
        ...(changeFields ? [{ keyPath: path, value: request.fields }] : []),
        ...(changeColors ? [{ keyPath: colorsPath, value: nextColors }] : []),
      ],
      snapshot,
    );
    if (
      (changeFields && !isDeepStrictEqual(after.raw, request.fields)) ||
      (status && after.result.colors !== nextColors)
    )
      throw new Problem(
        status ? "config.statusUnknown" : "config.titleUnknown",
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
