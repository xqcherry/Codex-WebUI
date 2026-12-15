import { titleField } from "./title-items.mts";
import { statusField } from "./status-line-items.mts";

// A capture is an exact snapshot. Unknown future fields cannot be expressed
// by the current slash parser, so never generate a command that drops them.
function argumentsFor(
  fields: readonly string[] | undefined,
  canonical: (field: string) => string | undefined,
) {
  if (!fields) return;
  if (fields.length === 0) return "--clear";
  const keys = fields.map(canonical);
  if (
    keys.some((key) => key === undefined) ||
    new Set(keys).size !== keys.length
  )
    return undefined;
  return keys.join(" ");
}

export function formatTitlePreset(fields: readonly string[] | undefined) {
  const args = argumentsFor(fields, titleField);
  return args ? "/title " + args : undefined;
}

export function formatStatusLinePreset(
  fields: readonly string[] | undefined,
  colors: boolean,
) {
  const args = argumentsFor(fields, statusField);
  return args
    ? "/statusline " + args + (colors ? " --colors" : " --no-colors")
    : undefined;
}
