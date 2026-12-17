// dev branch: every command and deferred UI entry is exposed.
export const showDeferred = true;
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
