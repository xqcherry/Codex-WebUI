type Origin = {
  scope: string;
  pluginId?: string | null;
};
type Translate = (label: string) => string;
const origins = {
  repo: "项目技能",
  user: "用户技能",
  system: "系统技能",
  admin: "管理员技能",
  plugin: "插件技能",
  unknown: "未知技能来源",
} as const;

export function skillScope({ scope, pluginId }: Origin): keyof typeof origins {
  if (pluginId) return "plugin";
  return scope === "repo" ||
    scope === "user" ||
    scope === "system" ||
    scope === "admin"
    ? scope
    : "unknown";
}

export function skillOrigin(skill: Origin, t: Translate) {
  const label = t(origins[skillScope(skill)]);
  return skill.pluginId ? label + " · " + skill.pluginId : label;
}

export function skillSearchText(
  skill: Origin & { name: string; description: string },
  t: Translate,
) {
  return [skill.name, skill.description, skill.scope, skillOrigin(skill, t)]
    .join(" ")
    .toLowerCase();
}
