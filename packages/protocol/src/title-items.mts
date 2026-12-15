// Codex CLI 0.177.4 TerminalTitleItem identifiers and legacy aliases.
export const titleFields = {
  "app-name": "应用名称",
  "project-name": "项目名称",
  "current-dir": "当前目录",
  activity: "活动提示",
  "run-state": "运行状态",
  "thread-name": "会话名称",
  "thread-title": "会话标题",
  "git-branch": "Git 分支",
  "context-remaining": "剩余上下文",
  "context-used": "已用上下文",
  "five-hour-limit": "短周期剩余额度",
  "weekly-limit": "长周期剩余额度",
  "codex-version": "CLI 版本",
  "used-tokens": "已用令牌",
  "total-input-tokens": "输入令牌",
  "total-output-tokens": "输出令牌",
  "thread-credits": "会话积分",
  "estimated-thread-cost": "预估会话成本",
  "thread-id": "会话 ID",
  "fast-mode": "服务档位",
  daybreak: "Daybreak",
  model: "模型",
  "model-with-reasoning": "模型与推理强度",
  reasoning: "推理强度",
  "task-progress": "任务进度",
} as const;
export type TitleField = keyof typeof titleFields;
const aliases: Readonly<Record<string, TitleField>> = {
  project: "project-name",
  spinner: "activity",
  status: "run-state",
  thread: "thread-title",
  "context-usage": "context-used",
  "session-id": "thread-id",
  "model-name": "model",
};
export const defaultTitle: readonly TitleField[] = [
  "activity",
  "thread-name",
  "project-name",
];

export function titleField(id: string): TitleField | undefined {
  if (Object.hasOwn(titleFields, id)) return id as TitleField;
  if (Object.hasOwn(aliases, id)) return aliases[id];
}
export function titleArguments(arg: string): TitleField[] | undefined {
  if (arg === "--clear") return [];
  const parts = arg.trim().split(/\s+/);
  const fields = parts.map(titleField);
  if (fields.some((key) => !key) || new Set(fields).size !== fields.length)
    return undefined;
  return fields as TitleField[];
}
