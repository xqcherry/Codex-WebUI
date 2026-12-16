// docs/11-command-acceptance.md: sections I–II only. Keep later work dormant.
export const showDeferred = false;
const core = new Set([
  "project",
  "new",
  "rename",
  "pwd",
  "cwd",
  "status",
  "model",
  "fast",
  "usage",
  "warnings",
  "help",
  "permissions",
  "plan",
  "goal",
  "diff",
  "review",
]);

export function released(name: string) {
  return showDeferred || core.has(name);
}
