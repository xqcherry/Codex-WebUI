import type { ServiceTier } from "./models";

const id = /^[A-Za-z0-9][A-Za-z0-9._:/-]{0,127}$/;
const effort = /^[a-z][a-z0-9_-]{0,23}$/;

export type ModelCommand = {
  model: string;
  effort?: string;
  tier?: ServiceTier;
};

// Accepted native model recall syntax. Human-readable searches without flags
// continue through the picker, not through the assignment parser.
export function parseModelCommand(value: string): ModelCommand | undefined {
  if (/[^\S \t]/.test(value)) return;
  const [model, ...tokens] = value.trim().split(/[ \t]+/);
  if (!id.test(model)) return;
  const settings: ModelCommand = { model };
  for (let i = 0; i < tokens.length; i++) {
    const option = /^(--reasoning|--speed)(?:=(.*))?$/.exec(tokens[i]);
    if (!option) return;
    const arg = option[2] ?? tokens[++i];
    if (option[1] === "--reasoning") {
      if (settings.effort !== undefined || !arg || !effort.test(arg)) return;
      settings.effort = arg;
    } else {
      if (settings.tier !== undefined || (arg !== "fast" && arg !== "standard"))
        return;
      settings.tier = arg === "fast" ? "priority" : "default";
    }
  }
  return settings;
}

export function formatModelCommand({
  model,
  effort: reasoning,
  tier,
}: ModelCommand) {
  if (!id.test(model) || (reasoning && !effort.test(reasoning))) return;
  return (
    "/model " +
    model +
    (reasoning ? " --reasoning=" + reasoning : "") +
    (tier ? " --speed=" + (tier === "priority" ? "fast" : "standard") : "")
  );
}
