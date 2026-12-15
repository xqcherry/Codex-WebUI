import { z } from "zod";

export const nativeApproval = z.union([
  z.enum(["untrusted", "on-request", "never"]),
  z.strictObject({
    granular: z.strictObject({
      sandbox_approval: z.boolean(),
      rules: z.boolean(),
      skill_approval: z.boolean().default(false),
      request_permissions: z.boolean().default(false),
      mcp_elicitations: z.boolean(),
    }),
  }),
]);
export const reviewerId = z.enum(["user", "auto_review", "guardian_subagent"]);
export const permissionPreset = z.strictObject({
  profile: z
    .string()
    .min(1)
    .max(256)
    .refine((value) => !/[\u0000-\u001f\u007f]/.test(value)),
  policy: nativeApproval,
  reviewer: reviewerId,
});
export type PermissionPreset = z.infer<typeof permissionPreset>;

// Lex only words and quotes from the CLI preset. Never expand shell syntax or
// dispatch a shell process. Tokens are then checked against the fixed grammar.
function words(value: string) {
  if (/[\r\n\0]/.test(value) || value.length > 4096) return;
  const result: string[] = [];
  let word = "";
  let begun = false;
  let quote = "";
  for (let i = 0; i < value.length; i++) {
    const c = value[i];
    if (c === "\\" && quote !== "'") {
      if (++i === value.length) return;
      const next = value[i];
      // Shell double quotes only escape a handful of characters.
      word += quote === '"' && !'\\"$`'.includes(next) ? "\\" + next : next;
      begun = true;
    } else if (quote) {
      if (c === quote) quote = "";
      else word += c;
    } else if (c === "'" || c === '"') {
      quote = c;
      begun = true;
    } else if (c === " " || c === "\t") {
      if (begun) result.push(word);
      word = "";
      begun = false;
    } else {
      word += c;
      begun = true;
    }
  }
  if (quote) return;
  if (begun) result.push(word);
  return result;
}

export function parsePermissionPreset(
  input: string,
): PermissionPreset | undefined {
  const tokens = words(input);
  if (!tokens?.length) return;
  const [profile, ...options] = tokens;
  if (profile.startsWith("-")) return;
  let policy: unknown;
  let reviewer: string | undefined;
  for (let i = 0; i < options.length; i++) {
    const match = /^(--approval-policy|--reviewer)(?:=(.*))?$/.exec(options[i]);
    if (!match) return;
    const arg = match[2] ?? options[++i];
    if (!arg) return;
    if (match[1] === "--reviewer") {
      if (reviewer !== undefined) return;
      reviewer = arg;
    } else {
      if (policy !== undefined) return;
      try {
        policy = arg.startsWith("{") ? JSON.parse(arg) : arg;
      } catch {
        return;
      }
    }
  }
  const parsed = permissionPreset.safeParse({ profile, policy, reviewer });
  return parsed.success ? parsed.data : undefined;
}

const literalWord = (text: string) =>
  /^[a-zA-Z0-9_:.\/-]+$/.test(text)
    ? text
    : "'" + text.replaceAll("'", "'\\''") + "'";

export function formatPermissionPreset(input: PermissionPreset) {
  const parsed = permissionPreset.safeParse(input);
  if (!parsed.success || parsed.data.profile.startsWith("-")) return;
  const { profile, policy, reviewer } = parsed.data;
  return (
    "/permissions " +
    literalWord(profile) +
    " --approval-policy=" +
    literalWord(typeof policy === "string" ? policy : JSON.stringify(policy)) +
    " --reviewer=" +
    reviewer
  );
}
