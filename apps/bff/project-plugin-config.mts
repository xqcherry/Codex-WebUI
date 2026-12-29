import { isDeepStrictEqual } from "node:util";
import { documentOf } from "./config-file.mts";
import { Problem } from "./native.mts";

export const projectPluginId = /^[a-zA-Z\d_-]+@[a-zA-Z\d_-]+$/;
const unsupported = () => new Problem("config.pluginFormat");
export function pluginEnabled(config: unknown, id: string): boolean | null {
  const value = (config as any)?.plugins?.[id]?.enabled;
  if (value === undefined) return null;
  if (typeof value !== "boolean") throw unsupported();
  return value;
}

/** Change one scalar in a normal TOML table. Reparse to prove that no other
 * assignments were modified, including when the document uses multiline text.
 */
export function projectPluginText(
  original: string | null,
  id: string,
  value: boolean | null,
) {
  if (!projectPluginId.test(id)) throw unsupported();
  const doc = documentOf(original) as Record<string, any>;
  if (
    doc.plugins !== undefined &&
    (!doc.plugins ||
      typeof doc.plugins !== "object" ||
      Array.isArray(doc.plugins))
  )
    throw unsupported();
  const local = pluginEnabled(doc, id);
  if (local === value) throw new Problem("config.unchanged");
  const table = doc.plugins?.[id];
  if (table != null && (typeof table !== "object" || Array.isArray(table)))
    throw unsupported();
  const text = original ?? "";
  const eol = text.includes("\r\n") ? "\r\n" : "\n";
  const lines = text.split(eol);
  const header = "[plugins." + JSON.stringify(id) + "]";
  const alternative = "[plugins.'" + id + "']";
  const parseHeader = (line: string) =>
    /^\s*(\[plugins\.(?:"[^"]+"|'[^']+')\])\s*(#.*)?$/.exec(line);
  const index = lines.findIndex((line) => {
    const hit = parseHeader(line);
    return hit?.[1] === header || hit?.[1] === alternative;
  });
  const scalar =
    /^(\s*(?:enabled|"enabled"|'enabled')\s*=\s*)(?:true|false)(\s*(#.*)?)$/;
  let line = index + 1;
  while (
    index >= 0 &&
    line < lines.length &&
    !/^\s*\[/.test(lines[line]) &&
    !scalar.test(lines[line])
  )
    line++;
  const hit = index < 0 ? null : scalar.exec(lines[line] ?? "");

  if (value === null) {
    if (!hit || !table) throw unsupported();
    lines[line] = hit[3] ?? "";
    delete table.enabled;
    // An empty plugin table enables the plugin in this CLI. Restore
    // inheritance by removing the table header, not just the scalar.
    if (!Object.keys(table).length) {
      lines[index] = parseHeader(lines[index])?.[2] ?? "";
      delete doc.plugins[id];
      if (
        !Object.keys(doc.plugins).length &&
        !lines.some((entry) => /^\s*\[plugins\]\s*(?:#.*)?$/.test(entry))
      )
        delete doc.plugins;
    }
  } else {
    if (local !== null && !hit) throw unsupported();
    if (hit) lines[line] = hit[1] + value + (hit[2] ?? "");
    else if (index >= 0) lines.splice(index + 1, 0, "enabled = " + value);
    else lines.push(header, "enabled = " + value, "");
    const plugins = (doc.plugins ??= Object.create(null));
    (plugins[id] ??= Object.create(null)).enabled = value;
  }
  const next = lines.join(eol);
  if (
    Buffer.byteLength(next) > 1_048_576 ||
    !isDeepStrictEqual(documentOf(next), doc)
  )
    throw unsupported();
  return next;
}
